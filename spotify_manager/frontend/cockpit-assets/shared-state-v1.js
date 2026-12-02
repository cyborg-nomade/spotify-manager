import { api, downloadAttachment, hasPassword } from "./requests-v1.js";
import { renderSharedStateStatus } from "./signal-board-v1.js";
import { setBusy, showToast } from "./ui-v1.js";

let sharedStateSnapshot = null;
let sharedStateEditorSchema = null;
let sharedStateEditorBaseline = "";
let sharedStateEditorNamespace = "";
let sharedStateEditorMode = "guided";
let sharedStateWorkingValue = {};

const stateDialog = document.getElementById("stateDialog");
const stateNamespaceSelect = document.getElementById("stateNamespaceSelect");
const stateEditor = document.getElementById("stateEditor");
const stateGuidedEditor = document.getElementById("stateGuidedEditor");
const stateEditorStatus = document.getElementById("stateEditorStatus");
const stateRevision = document.getElementById("stateRevision");
const stateModeButtons = stateDialog.querySelectorAll(
  '[data-action="stateEditorMode"]',
);
const stateMutationButtons = stateDialog.querySelectorAll(
  '[data-action="saveSharedState"], [data-action="reloadSharedState"]',
);
let stateEditorRequest = null;

function stateEditorValue(documentState, namespace) {
  if (!namespace) return documentState;
  const envelope =
    documentState && documentState.namespaces
      ? documentState.namespaces[namespace]
      : null;
  return envelope ? envelope.value : {};
}

function cloneStateValue(value) {
  return JSON.parse(JSON.stringify(value));
}

function populateStateNamespaceSelect(documentState, preferredNamespace) {
  const namespaces = (documentState && documentState.namespaces) || {};
  stateNamespaceSelect.replaceChildren(new Option("Entire state", ""));
  Object.keys(namespaces)
    .sort(function (left, right) {
      return left.localeCompare(right);
    })
    .forEach(function (namespace) {
      const definition =
        sharedStateEditorSchema && sharedStateEditorSchema.namespaces
          ? sharedStateEditorSchema.namespaces[namespace]
          : null;
      const label =
        definition && definition.label
          ? namespace + " · " + definition.label
          : namespace;
      stateNamespaceSelect.add(new Option(label, namespace));
    });
  stateNamespaceSelect.value = Object.prototype.hasOwnProperty.call(
    namespaces,
    preferredNamespace,
  )
    ? preferredNamespace
    : "";
  return stateNamespaceSelect.value;
}

function stateEditorDefinition() {
  if (!sharedStateEditorSchema) return { rules: [] };
  if (!sharedStateEditorNamespace)
    return sharedStateEditorSchema.document || { rules: [] };
  return (
    sharedStateEditorSchema.namespaces[sharedStateEditorNamespace] || {
      rules: [],
    }
  );
}

function statePointer(path) {
  return (
    "/" +
    path
      .map(function (segment) {
        return String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
      })
      .join("/")
  );
}

function stateRuleMatches(pattern, path) {
  const expected = pattern.split("/").slice(1);
  if (expected.length !== path.length) return false;
  return expected.every(function (segment, index) {
    return (
      segment === "*" ||
      segment === String(path[index]).replace(/~/g, "~0").replace(/\//g, "~1")
    );
  });
}

function stateEditorRule(path) {
  let rules = (stateEditorDefinition().rules || []).slice();
  let rulePath = path;
  if (
    !sharedStateEditorNamespace &&
    path.length >= 3 &&
    path[0] === "namespaces" &&
    path[2] === "value"
  ) {
    const namespaceDefinition = sharedStateEditorSchema.namespaces[path[1]];
    if (namespaceDefinition)
      rules = rules.concat(namespaceDefinition.rules || []);
    rulePath = path.slice(3);
  }
  return (
    rules.find(function (rule) {
      return stateRuleMatches(rule.path, rulePath);
    }) || {}
  );
}

function stateValueLabel(value) {
  if (value === null) return "null";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function setStateWorkingValue(path, value) {
  let target = sharedStateWorkingValue;
  for (let index = 0; index < path.length - 1; index += 1) {
    target = target[path[index]];
  }
  target[path[path.length - 1]] = value;
  stateEditor.value = JSON.stringify(sharedStateWorkingValue, null, 2);
  updateStateEditorStatus();
}

function createStateScalarControl(value, path, readOnly) {
  const rule = stateEditorRule(path);
  if (readOnly || rule.read_only || value === null) {
    const output = document.createElement("div");
    output.className = "state-field-readonly";
    output.textContent = stateValueLabel(value);
    return output;
  }
  if (rule.control === "select") {
    const select = document.createElement("select");
    select.className = "state-field-control";
    (rule.options || []).forEach(function (optionValue) {
      const option = document.createElement("option");
      option.value = JSON.stringify(optionValue);
      option.textContent = stateValueLabel(optionValue);
      option.selected = optionValue === value;
      select.appendChild(option);
    });
    select.addEventListener("change", function () {
      setStateWorkingValue(path, JSON.parse(select.value));
    });
    return select;
  }
  if (typeof value === "boolean") {
    const booleanWrap = document.createElement("div");
    booleanWrap.className = "state-field-boolean";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = value;
    checkbox.setAttribute("aria-label", String(path[path.length - 1]));
    checkbox.addEventListener("change", function () {
      setStateWorkingValue(path, checkbox.checked);
    });
    booleanWrap.appendChild(checkbox);
    return booleanWrap;
  }
  const input = document.createElement("input");
  input.className = "state-field-control";
  if (typeof value === "number") {
    input.type = "number";
    input.step = Number.isInteger(value) ? "1" : "any";
    input.value = String(value);
    input.addEventListener("change", function () {
      const next = Number(input.value);
      if (!Number.isFinite(next)) {
        input.value = String(value);
        showToast("Enter a valid number", "err");
        return;
      }
      setStateWorkingValue(path, next);
    });
  } else {
    input.type = "text";
    input.value = String(value);
    input.addEventListener("input", function () {
      setStateWorkingValue(path, input.value);
    });
  }
  return input;
}

function stateContainerCount(value) {
  return Array.isArray(value) ? value.length : Object.keys(value).length;
}

function renderStateTreeEntries(container, value, path, readOnly) {
  const entries = Array.isArray(value)
    ? value.map(function (item, index) {
        return [index, item];
      })
    : Object.entries(value);
  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "state-tree-empty";
    empty.textContent = Array.isArray(value) ? "Empty array" : "Empty object";
    container.appendChild(empty);
    return;
  }
  entries.forEach(function (entry) {
    const key = entry[0];
    const child = entry[1];
    const childPath = path.concat([key]);
    const rule = stateEditorRule(childPath);
    const childReadOnly = readOnly || Boolean(rule.read_only);
    if (child !== null && typeof child === "object") {
      const details = document.createElement("details");
      const summary = document.createElement("summary");
      const name = document.createElement("span");
      name.textContent = String(key);
      const count = document.createElement("span");
      count.className = "state-tree-count";
      count.textContent =
        (Array.isArray(child) ? "array" : "object") +
        " · " +
        stateContainerCount(child);
      summary.appendChild(name);
      summary.appendChild(count);
      details.appendChild(summary);
      details.addEventListener("toggle", function () {
        if (!details.open || details.dataset.loaded === "true") return;
        const children = document.createElement("div");
        children.className = "state-tree state-tree-children";
        renderStateTreeEntries(children, child, childPath, childReadOnly);
        details.appendChild(children);
        details.dataset.loaded = "true";
      });
      container.appendChild(details);
      return;
    }
    const row = document.createElement("div");
    row.className = "state-field-row";
    const label = document.createElement("div");
    label.className = "state-field-name";
    label.textContent = String(key);
    label.title = statePointer(childPath);
    row.appendChild(label);
    row.appendChild(createStateScalarControl(child, childPath, childReadOnly));
    container.appendChild(row);
  });
}

function renderGuidedStateEditor() {
  stateGuidedEditor.replaceChildren();
  const tree = document.createElement("div");
  tree.className = "state-tree";
  renderStateTreeEntries(tree, sharedStateWorkingValue, [], false);
  stateGuidedEditor.appendChild(tree);
}

function updateStateEditorStatus() {
  const changed = stateEditorHasUnsavedChanges();
  stateEditorStatus.textContent = changed
    ? "Unsaved changes"
    : "Saved snapshot";
  stateEditorStatus.style.color = changed
    ? "const(--yellow)"
    : "const(--muted)";
}

function renderStateEditor(documentState, namespace) {
  sharedStateEditorNamespace = namespace;
  sharedStateWorkingValue = cloneStateValue(
    stateEditorValue(documentState, namespace),
  );
  sharedStateEditorBaseline = JSON.stringify(sharedStateWorkingValue);
  stateEditor.value = JSON.stringify(sharedStateWorkingValue, null, 2);
  renderGuidedStateEditor();
  updateStateEditorStatus();
}

function stateEditorHasUnsavedChanges() {
  if (sharedStateEditorMode === "advanced") {
    try {
      return (
        JSON.stringify(JSON.parse(stateEditor.value)) !==
        sharedStateEditorBaseline
      );
    } catch (e) {
      return true;
    }
  }
  return JSON.stringify(sharedStateWorkingValue) !== sharedStateEditorBaseline;
}

function setStateEditorMode(mode) {
  if (mode === sharedStateEditorMode) return;
  if (mode === "guided") {
    try {
      sharedStateWorkingValue = JSON.parse(stateEditor.value);
    } catch (e) {
      showToast("Fix the invalid JSON before returning to Guided mode", "err");
      return;
    }
    renderGuidedStateEditor();
  } else {
    stateEditor.value = JSON.stringify(sharedStateWorkingValue, null, 2);
  }
  showStateEditorMode(mode);
  updateStateEditorStatus();
}

function showStateEditorMode(mode) {
  sharedStateEditorMode = mode;
  stateGuidedEditor.hidden = mode !== "guided";
  stateEditor.hidden = mode !== "advanced";
  stateModeButtons.forEach(function (button) {
    const active = button.dataset.stateEditorMode === mode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function readStateEditorValue() {
  if (sharedStateEditorMode === "advanced") {
    return JSON.parse(stateEditor.value);
  }
  return cloneStateValue(sharedStateWorkingValue);
}

function renderSharedState(snapshot, preferredNamespace) {
  sharedStateSnapshot = snapshot;
  const documentState = snapshot && snapshot.document;
  renderSharedStateStatus({
    revision: snapshot.revision,
    updated_at: documentState && documentState.updated_at,
    namespaces: (documentState && documentState.namespaces) || {},
  });
  stateRevision.textContent = snapshot.revision || "Unknown revision";
  const namespace = populateStateNamespaceSelect(
    documentState,
    preferredNamespace,
  );
  renderStateEditor(documentState, namespace);
}

function setStateEditorPending(pending) {
  stateNamespaceSelect.disabled = pending;
  stateEditor.disabled = pending;
  stateGuidedEditor.inert = pending;
  for (const button of stateModeButtons) button.disabled = pending;
  for (const button of stateMutationButtons) button.disabled = pending;
}

function beginStateEditorRequest(button, label) {
  const request = { button };
  stateEditorRequest = request;
  setBusy(button, true, label);
  if (stateDialog.open) setStateEditorPending(true);
  return request;
}

function finishStateEditorRequest(request) {
  if (request !== stateEditorRequest) return;
  stateEditorRequest = null;
  if (!request) return;
  setBusy(request.button, false);
  setStateEditorPending(false);
}

function currentStateEditorRequest(request) {
  return request === stateEditorRequest && hasPassword();
}

async function loadSharedStateEditor(button, opening) {
  if (stateEditorRequest) return;
  const request = beginStateEditorRequest(
    button,
    opening ? "Loading state…" : "Reloading state…",
  );
  try {
    const [snapshot, schema] = await Promise.all([
      api("/state"),
      sharedStateEditorSchema ?? api("/state/schema"),
    ]);
    if (!currentStateEditorRequest(request)) return;
    sharedStateEditorSchema = schema;
    renderSharedState(snapshot, sharedStateEditorNamespace);
    if (opening) stateDialog.showModal();
    else showToast("Shared state reloaded", "ok");
  } catch (error) {
    if (currentStateEditorRequest(request))
      showToast(
        error.detail ||
          (opening
            ? "Could not load shared state"
            : "Could not reload shared state"),
        "err",
      );
  } finally {
    finishStateEditorRequest(request);
  }
}

function switchSharedStateNamespace(select) {
  const nextNamespace = select.value;
  if (
    stateEditorHasUnsavedChanges() &&
    !confirm("Discard unsaved state edits and change namespace?")
  ) {
    select.value = sharedStateEditorNamespace;
    return;
  }
  renderStateEditor(sharedStateSnapshot.document, nextNamespace);
}

function closeSharedState() {
  if (
    stateEditorHasUnsavedChanges() &&
    !confirm("Discard unsaved state edits?")
  )
    return;
  finishStateEditorRequest(stateEditorRequest);
  stateDialog.close();
}

async function saveSharedState(button) {
  if (!sharedStateSnapshot || stateEditorRequest) return;
  let editedValue;
  try {
    editedValue = readStateEditorValue();
  } catch {
    showToast("State editor contains invalid JSON", "err");
    return;
  }
  const namespace = stateNamespaceSelect.value;
  if (
    namespace &&
    (!editedValue ||
      typeof editedValue !== "object" ||
      Array.isArray(editedValue))
  ) {
    showToast("A state namespace must contain a JSON object", "err");
    return;
  }
  const confirmation = namespace
    ? `Replace the shared state namespace “${namespace}”?`
    : "Replace the complete shared application state?";
  if (!confirm(confirmation)) return;

  const path = namespace
    ? "/state/namespaces/" + encodeURIComponent(namespace)
    : "/state";
  const key = namespace ? "value" : "document";
  const json = {
    expected_revision: sharedStateSnapshot.revision,
    [key]: editedValue,
  };
  const request = beginStateEditorRequest(button, "Saving state…");
  try {
    const saved = await api(path, { method: "PUT", json });
    if (!currentStateEditorRequest(request)) return;
    renderSharedState(saved, namespace);
    showToast(
      namespace ? namespace + " state saved" : "Shared state saved",
      "ok",
    );
  } catch (error) {
    if (!currentStateEditorRequest(request)) return;
    const message =
      error.status === 409
        ? "State changed elsewhere. Reload before saving."
        : error.detail || "Could not save shared state";
    showToast(message, "err");
  } finally {
    finishStateEditorRequest(request);
  }
}

async function exportSharedState(button) {
  setBusy(button, true, "Exporting state…");
  try {
    await downloadAttachment("/state/export", "spotify-manager-state.json");
    if (hasPassword()) showToast("State snapshot downloaded", "ok");
  } catch (error) {
    if (hasPassword())
      showToast(error.detail || "Could not export shared state", "err");
  } finally {
    setBusy(button, false);
  }
}

export function resetSharedStateEditor() {
  finishStateEditorRequest(stateEditorRequest);
  if (stateDialog.open) stateDialog.close();
  sharedStateSnapshot = null;
  sharedStateEditorSchema = null;
  sharedStateEditorNamespace = "";
  sharedStateWorkingValue = {};
  sharedStateEditorBaseline = "{}";
  stateEditor.value = "";
  stateGuidedEditor.replaceChildren();
  stateNamespaceSelect.replaceChildren(new Option("Entire state", ""));
  stateRevision.textContent = "Loading…";
  showStateEditorMode("guided");
  updateStateEditorStatus();
}

export const sharedStateActions = {
  openSharedState(button) {
    return loadSharedStateEditor(button, true);
  },
  reloadSharedState(button) {
    if (
      stateEditorHasUnsavedChanges() &&
      !confirm("Discard unsaved state edits and reload?")
    )
      return;
    return loadSharedStateEditor(button, false);
  },
  stateEditorMode(button) {
    setStateEditorMode(button.dataset.stateEditorMode);
  },
  closeSharedState,
  saveSharedState,
  exportSharedState,
};

stateDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeSharedState();
});
stateNamespaceSelect.addEventListener("change", () => {
  switchSharedStateNamespace(stateNamespaceSelect);
});
stateEditor.addEventListener("input", () => {
  if (sharedStateEditorMode === "advanced") updateStateEditorStatus();
});

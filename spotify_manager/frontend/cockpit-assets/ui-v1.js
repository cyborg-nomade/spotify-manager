const entities = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

let toastTimer;

export function showToast(message, kind) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.className = "toast show" + (kind ? " " + kind : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.className = "toast";
  }, 3200);
}

export function esc(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => entities[character],
  );
}

export function setBusy(button, busy, label = "Working…") {
  if (!button) return;
  button.dataset.busy = String(busy);
  if (busy) {
    button.dataset.label = button.innerHTML;
    button.dataset.title = button.title;
    button.dataset.ariaLabel = button.getAttribute("aria-label") || "";
    button.innerHTML = '<span class="spinner"></span>';
    button.title = label;
    button.setAttribute("aria-label", label);
    button.disabled = true;
    return;
  }
  button.innerHTML = button.dataset.label || button.innerHTML;
  button.title = button.dataset.title || "";
  if (button.dataset.ariaLabel) {
    button.setAttribute("aria-label", button.dataset.ariaLabel);
  } else {
    button.removeAttribute("aria-label");
  }
  button.disabled = button.dataset.flushBlocked === "true";
}

export function renderResult(element, html) {
  element.innerHTML = html;
  element.classList.add("show");
}

export function renderError(element, error) {
  renderResult(
    element,
    `<div class="kv" style="color:var(--red)">✕ ${esc(error.detail || "Error")}</div>`,
  );
}

export function isAnalysisActive(status) {
  return ["queued", "running", "waiting", "cancelling"].includes(status);
}

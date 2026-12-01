import { PlaylistJob, renderLog } from "./playlist-job-v1.js";
import { esc, renderResult } from "./ui-v1.js";

const releaseFilters = ["Single", "Compilation", "Live"];
const releasePlanSelector = "[data-new-kids-plan]";

function renderPlanCatalogue(choice) {
  return choice.releases
    .map((release) => {
      const current = release.spotify_id === choice.current_release_id;
      const title = esc(release.name) + (current ? " · current album" : "");
      return `<div class="plan-release" data-release-id="${esc(release.spotify_id)}"
        data-release-name="${esc(release.name)}" data-release-type="${esc(release.release_type)}">
        <div>${title}</div>
        <div class="playlist-dates">${esc(release.release_type)} · ${esc(release.release_date)}
          · ${esc(release.total_tracks)} tracks${release.saved ? " · saved" : ""}</div>
        <button class="ghost" data-action="editNewKidsPlan" data-operation="add"
          data-id="${esc(release.spotify_id)}">Add to plan</button>
      </div>`;
    })
    .join("");
}

function renderCurrentEdition(choice) {
  if (!choice.migration || choice.current_release_id) return "";
  const options = choice.releases.map(
    (release) => `<option value="${esc(release.spotify_id)}">
      ${esc(release.name)} · ${esc(release.release_date)}</option>`,
  );
  return `<label>Current edition<select data-plan-current>
    <option value="">Choose the current album</option>${options.join("")}</select></label>
    <label><input type="checkbox" data-plan-confirm-current>
      I confirm this edition contains the current track</label>`;
}

function renderReleasePlan(choice) {
  const album = esc(choice.queue_album || "Unknown");
  const track = esc(choice.current_track || "Unknown");
  const context = choice.migration
    ? `Current album: ${album} · current track: ${track}. Include the current album in the plan. Earlier entries count as completed; listening continues at the current track.`
    : `Queue 2 album: ${album}. Choose it explicitly to include it. Listening starts at the first selected release.`;
  const title = choice.migration
    ? "migrate existing listening plan"
    : "choose a four-release plan";
  const filters = releaseFilters.map(
    (type) =>
      `<label><input type="checkbox" data-plan-filter="${type}"> ${type} releases</label>`,
  );
  return `<div class="new-wine-choice new-kids-plan" data-new-kids-plan="${esc(choice.request_id)}"
    data-current-id="${esc(choice.current_release_id)}"
    data-selection="${esc(JSON.stringify(choice.selected_release_ids || []))}">
    <div class="new-wine-choice-title">${esc(choice.artist)} · ${title}</div>
    <div class="playlist-dates">${context}</div>${renderCurrentEdition(choice)}
    ${choice.notice ? `<div role="status">${esc(choice.notice)}</div>` : ""}
    <ol class="plan-order" aria-label="Listening order"></ol><div class="plan-count"></div>
    <div class="plan-filters">${filters.join("")}</div>
    <div class="plan-catalogue">${renderPlanCatalogue(choice) || "No releases found."}</div>
    <label><input type="checkbox" data-plan-short> Confirm a shorter plan (1–3 releases)</label>
    <div class="plan-controls">
      <button data-action="submitNewKidsPlan" data-choice="plan_select" disabled>Use this plan</button>
      <button class="ghost" data-action="submitNewKidsPlan" data-choice="__skip__">${choice.migration ? "Skip artist this run" : "Skip transfer"}</button>
      <button class="danger" data-action="submitNewKidsPlan" data-choice="__quit__">Quit</button>
    </div></div>`;
}

function renderPlanOrder(selected, names, currentId) {
  return selected
    .map((id, index) => {
      const name = esc(names.get(id));
      const controls = [
        ["up", "Move up", index === 0],
        ["down", "Move down", index === selected.length - 1],
        ["remove", "Remove", id === currentId],
      ];
      return `<li>${name}<div>${controls
        .map(
          ([operation, label, disabled]) =>
            `<button class="ghost" data-action="editNewKidsPlan" data-operation="${operation}"
              data-id="${esc(id)}" aria-label="${label} ${name}"${disabled ? " disabled" : ""}>${label}</button>`,
        )
        .join("")}</div></li>`;
    })
    .join("");
}

function updateReleasePlan(editor) {
  const selected = JSON.parse(editor.dataset.selection);
  const currentId = editor.dataset.currentId;
  const excludedTypes = new Set(
    Array.from(
      editor.querySelectorAll("[data-plan-filter]:not(:checked)"),
      (input) => input.dataset.planFilter,
    ),
  );
  const names = new Map();
  for (const row of editor.querySelectorAll("[data-release-id]")) {
    const { releaseId, releaseName, releaseType } = row.dataset;
    row.hidden = releaseId !== currentId && excludedTypes.has(releaseType);
    row.querySelector("button").disabled =
      selected.length >= 4 || selected.includes(releaseId);
    names.set(releaseId, releaseName);
  }
  editor.querySelector(".plan-order").innerHTML = renderPlanOrder(
    selected,
    names,
    currentId,
  );
  editor.querySelector(".plan-count").textContent =
    `${selected.length} / 4 selected`;
  const current = editor.querySelector("[data-plan-current]");
  const confirmed = editor.querySelector(
    "[data-plan-confirm-current]",
  )?.checked;
  const unresolved =
    current && (!selected.includes(current.value) || !confirmed);
  const short = editor.querySelector("[data-plan-short]").checked;
  editor.querySelector('[data-choice="plan_select"]').disabled =
    !selected.length || unresolved || (selected.length < 4 && !short);
}

function editReleasePlan(button) {
  const editor = button.closest(releasePlanSelector);
  const selected = JSON.parse(editor.dataset.selection);
  const { id, operation } = button.dataset;
  const index = selected.indexOf(id);
  if (operation === "add" && index === -1 && selected.length < 4)
    selected.push(id);
  if (operation === "remove" && index !== -1) selected.splice(index, 1);
  const next = index + (operation === "up" ? -1 : 1);
  if (
    ["up", "down"].includes(operation) &&
    index !== -1 &&
    next >= 0 &&
    next < selected.length
  )
    [selected[index], selected[next]] = [selected[next], selected[index]];
  editor.dataset.selection = JSON.stringify(selected);
  updateReleasePlan(editor);
  const candidates = Array.from(
    editor.querySelectorAll('[data-action="editNewKidsPlan"]:enabled'),
  ).filter((candidate) => candidate.dataset.id === id);
  const focus =
    candidates.find((candidate) => candidate.dataset.operation === operation) ||
    candidates[0];
  focus?.focus({ preventScroll: true });
}

document.addEventListener("change", (event) => {
  if (
    !event.target.matches(
      "[data-plan-filter], [data-plan-short], [data-plan-current], [data-plan-confirm-current]",
    )
  )
    return;
  const editor = event.target.closest(releasePlanSelector);
  if (editor) updateReleasePlan(editor);
});

function renderAlbumChoice(choice, action) {
  if (!choice) return "";
  if (choice.kind === "release_plan") return renderReleasePlan(choice);
  const releases = choice.releases.map((release) => {
    let rank = "unranked";
    if (typeof release.popularity === "number")
      rank = `popularity ${release.popularity}`;
    else if (release.top_track_rank)
      rank = `top track #${release.top_track_rank}`;
    return `<button class="ghost" data-action="${action}" data-choice="${esc(release.spotify_id)}">
      <span class="new-wine-option-name">${esc(release.name)}</span>
      <span class="new-wine-option-meta">${esc(release.release_type)} · ${esc(release.release_date)}
        · ${esc(release.total_tracks)} tracks · ${rank}${release.saved ? " · saved" : ""}</span></button>`;
  });
  return `<div class="new-wine-choice">
    <div class="new-wine-choice-title">${esc(choice.artist)}</div>
    <div class="new-wine-options">${releases.join("")}</div>
    <div class="new-wine-controls">
      <button class="ghost" data-action="${action}" data-choice="__skip__">Skip</button>
      <button class="danger" data-action="${action}" data-choice="__quit__">Quit</button>
    </div></div>`;
}

function renderAlbumDecision(item) {
  const target = [
    item.target_release !== item.source_release && item.target_release,
    item.target_track,
  ]
    .filter(Boolean)
    .join(" · ");
  const score =
    typeof item.album_liked_tracks === "number"
      ? ` ${item.album_liked_tracks}/${item.album_total_tracks}`
      : "";
  const album = item.album_decision
    ? ` · album ${item.album_decision}${score}`
    : "";
  const notes = [];
  if (item.composer_playlist) {
    const position = item.composer_position
      ? ` · work ${item.composer_position}/${item.composer_limit || 40}`
      : "";
    notes.push(item.composer_playlist + position);
  }
  if (item.qualification_reasons?.length)
    notes.push(item.qualification_reasons.join(" · "));
  return `<div class="blast-selection new-kids-result">
    <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.source_track)}</div>
    <div class="blast-selection-match">${esc(item.source_release)}${target ? " → " + esc(target) : ""}</div>
    <div class="blast-selection-meta">${item.current_liked ? "liked" : "unliked"}
      · streak ${esc(item.consecutive_unliked)} · <span class="blast-action">${esc(item.action)}</span>${esc(album)}</div>
    ${notes.map((note) => `<div class="playlist-dates">${esc(note)}</div>`).join("")}</div>`;
}

function renderAlbumDecisions(job) {
  const results = job.new_kids_results || [];
  if (!results.length) return "";
  const promoted = results.filter(
    (item) => item.action === "great discovery",
  ).length;
  const released = results.filter((item) =>
    ["unlucky", "unfollowed"].includes(item.action),
  ).length;
  return `<div class="blast-summary">
    <div><strong>${esc(job.advanced || 0)}</strong><span>Advanced</span></div>
    <div><strong>${promoted}</strong><span>Promoted</span></div>
    <div><strong>${released}</strong><span>Released</span></div>
  </div>${results.map(renderAlbumDecision).join("")}`;
}

function renderAlbumTransfers(job, title) {
  const groups = [
    ["before", job.new_kids_prefill],
    ["after", job.new_kids_postfill],
  ];
  const rows = groups.flatMap(([stage, entries]) =>
    (entries || []).map(
      (item) => `<div class="blast-selection new-wine-cellar-result">
      <div class="blast-selection-title">${esc(item.artist)} · ${esc(item.track)}</div>
      <div class="blast-selection-meta">${stage} · <span class="blast-action">${esc(item.action)}</span></div>
    </div>`,
    ),
  );
  return rows.length
    ? `<div class="new-wine-refill"><div class="new-wine-choice-title">${title}</div>${rows.join("")}</div>`
    : "";
}

function renderAlbumState(job) {
  const processed = typeof job.processed === "number" ? job.processed : 0;
  const total =
    typeof job.total === "number" ? Math.max(job.total, processed) : null;
  const count = total === null ? processed : `${processed} / ${total}`;
  const meter =
    total === null
      ? '<span class="indeterminate"></span>'
      : `<span style="width:${total === 0 ? 100 : Math.min(100, Math.round((processed * 100) / total))}%"></span>`;
  let state = (job.dry_run ? "Dry run · " : "") + (job.detail || job.status);
  if (job.new_kids_resumed) state += " · resumed";
  const retry = new Date(job.retry_at ?? "");
  if (!Number.isNaN(retry.getTime()))
    state += " · retry at " + retry.toLocaleString();
  return `<div class="analysis-state">${esc(state)} · ${count}</div><div class="meter">${meter}</div>`;
}

function renderAlbumProgress(output, job, action, transferTitle) {
  const choice = job.new_kids_pending_choice;
  const key = choice
    ? JSON.stringify([job.job_id, choice.request_id || choice])
    : "";
  // Keep the draft and focused control when polling the same decision.
  const retained =
    key && output.dataset.albumChoice === key
      ? output.querySelector(".new-wine-choice")
      : null;
  const focus = retained?.contains(document.activeElement)
    ? document.activeElement
    : null;
  const catalogue = retained?.querySelector(".plan-catalogue");
  const scroll = catalogue?.scrollTop;
  renderResult(
    output,
    renderAlbumState(job) +
      renderAlbumDecisions(job) +
      renderAlbumTransfers(job, transferTitle) +
      renderAlbumChoice(choice, action) +
      renderLog(job.logs || []),
  );
  output.dataset.albumChoice = key;
  if (retained) {
    output.querySelector(".new-wine-choice").replaceWith(retained);
    focus?.focus({ preventScroll: true });
    if (catalogue) catalogue.scrollTop = scroll;
  } else {
    const editor = output.querySelector(releasePlanSelector);
    if (editor) updateReleasePlan(editor);
  }
  const log = output.querySelector(".analysis-log");
  log.scrollTop = log.scrollHeight;
}

function albumJob({ suffix, prefix, route, command, label, choice, transfer }) {
  return new PlaylistJob({
    path: `/commands/${route}`,
    command,
    outputId: `${prefix}Progress`,
    startAction: `start${suffix}`,
    stopAction: `cancel${suffix}`,
    dryRunId: `${prefix}DryRun`,
    lockDryRun: true,
    reconnected: `Reconnected to ${label} flush`,
    startError: `Could not start ${label} flush`,
    stopError: `Could not stop ${label} flush`,
    restoreError: `Could not restore ${label} progress`,
    finished: `${label} flush finished`,
    renderProgress(output, job) {
      renderAlbumProgress(output, job, choice, transfer);
    },
  });
}

export const newKidsJob = albumJob({
  suffix: "NewKids",
  prefix: "newKids",
  route: "flush-new-kids",
  command: "flush_new_kids",
  label: "New Kids",
  choice: "newKidsChoice",
  transfer: "Queue 2 transfer",
});

export const queue2Job = albumJob({
  suffix: "Queue2",
  prefix: "queue2",
  route: "flush-queue-2",
  command: "flush_queue_2",
  label: "Queue 2",
  choice: "queue2Choice",
  transfer: "New Kids prefill",
});

function launchAlbumJob(job, label) {
  const dryRun = job.dryRun.checked;
  if (!dryRun && !confirm(`Apply the ${label} flush to Spotify?`)) return;
  return job.launch(new URLSearchParams({ dry_run: dryRun }));
}

function submitReleasePlan(button) {
  const editor = button.closest(releasePlanSelector);
  const job = queue2Job.output.contains(editor) ? queue2Job : newKidsJob;
  return job.submitChoice(button, {
    choice: button.dataset.choice,
    release_ids: JSON.parse(editor.dataset.selection),
    confirm_short: editor.querySelector("[data-plan-short]").checked,
    request_id: editor.dataset.newKidsPlan,
    current_release_id:
      editor.dataset.currentId ||
      editor.querySelector("[data-plan-current]")?.value ||
      null,
    confirm_current: Boolean(
      editor.querySelector("[data-plan-confirm-current]")?.checked,
    ),
  });
}

export const albumDiscoveryActions = {
  editNewKidsPlan: editReleasePlan,
  submitNewKidsPlan: submitReleasePlan,
  startNewKids() {
    return launchAlbumJob(newKidsJob, "New Kids");
  },
  newKidsChoice(button) {
    return newKidsJob.submitChoice(button, { choice: button.dataset.choice });
  },
  cancelNewKids() {
    return newKidsJob.cancel();
  },
  startQueue2() {
    return launchAlbumJob(queue2Job, "Queue 2");
  },
  queue2Choice(button) {
    return queue2Job.submitChoice(button, { choice: button.dataset.choice });
  },
  cancelQueue2() {
    return queue2Job.cancel();
  },
};

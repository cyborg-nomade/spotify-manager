import { archiveMessage } from "./archive-status-v1.js";

const $ = (id) => document.getElementById(id);
const passwordKey = "sm_pw";
const passwordRequired = "Enter your app password to continue.";

function savedPassword() {
  try {
    return localStorage.getItem(passwordKey) || "";
  } catch {
    return "";
  }
}

function rememberPassword(password) {
  try {
    if (password) localStorage.setItem(passwordKey, password);
    else localStorage.removeItem(passwordKey);
  } catch {
    // The current session can continue if browser storage is unavailable.
  }
}

export class ExplorerSession {
  constructor(selection, { opened, closed, refresh }) {
    this.selection = selection;
    this.opened = opened;
    this.closed = closed;
    this.refresh = refresh;
    this.generation = 0;
    this.attempt = null;
    this.selection.password = savedPassword();
    $("login").addEventListener("submit", (event) => {
      event.preventDefault();
      this.authenticate($("password").value);
    });
    $("lock").addEventListener("click", () => this.lock());
    $("retry").addEventListener("click", () => {
      if (this.selection.authenticated) this.refresh();
      else this.authenticate();
    });
    document.addEventListener("listening-auth-required", () =>
      this.lock(passwordRequired),
    );
  }

  lock(message = "") {
    this.generation++;
    this.attempt?.abort();
    this.attempt = null;
    this.selection.authenticated = false;
    this.selection.password = "";
    rememberPassword("");
    this.closed();
    $("workspace").hidden = true;
    $("login").hidden = false;
    $("lock").hidden = true;
    $("login-error").textContent = message;
    $("archive-years").textContent = "Private listening archive";
    $("archive-through").textContent =
      "Unlock to explore your published history.";
    archiveMessage("Your archive is locked.");
  }

  async authenticate(password = this.selection.password) {
    if (this.selection.authenticated) return;
    this.generation++;
    this.attempt?.abort();
    const controller = new AbortController();
    this.attempt = controller;
    this.selection.password = password;
    $("login-error").textContent = "";
    const signal = controller.signal;
    try {
      await this.request("/auth/check", null, signal);
      if (signal.aborted) return;
      this.selection.authenticated = true;
      rememberPassword(password);
      $("password").value = "";
      $("login").hidden = true;
      $("lock").hidden = false;
      await this.opened();
    } catch (error) {
      if (signal.aborted || error.status === 401) return;
      if (!this.selection.authenticated) $("login").hidden = false;
      archiveMessage(
        "Could not connect to Spotify Manager. Check the connection and retry.",
        true,
      );
      $("retry").hidden = false;
    } finally {
      if (this.attempt === controller) this.attempt = null;
    }
  }

  requireCurrent(generation) {
    if (generation !== this.generation)
      throw new DOMException("The Explorer session changed.", "AbortError");
  }

  async request(path, query, signal, method = "GET", options = {}) {
    const generation = this.generation;
    const suffix = query ? `?${new URLSearchParams(query)}` : "";
    const headers = { "X-App-Password": this.selection.password };
    if (options.body !== undefined)
      headers["Content-Type"] = "application/json";
    const response = await fetch(path + suffix, {
      method,
      headers,
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
      signal,
      cache: "no-store",
    });
    this.requireCurrent(generation);
    if (response.status === 401) {
      signal?.throwIfAborted();
      this.lock(passwordRequired);
      throw Object.assign(new Error("Authentication required."), {
        status: 401,
      });
    }
    const body = await (options.blob && response.ok
      ? response.blob()
      : response.json());
    this.requireCurrent(generation);
    if (!response.ok) {
      const message =
        typeof body.detail === "string"
          ? body.detail
          : "Check the selected dates, timezone, and filter values.";
      throw Object.assign(new Error(message), {
        status: response.status,
        conflict: response.headers.get("X-Listening-Conflict"),
      });
    }
    return body;
  }
}

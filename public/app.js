const state = {
  csrfToken: "",
  applications: [],
  clients: [],
  currentPage: "overview",
  licenses: [],
  searchTimer: null
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function toast(message, isError = false) {
  const element = document.createElement("div");
  element.className = `toast${isError ? " error" : ""}`;
  element.textContent = message;
  $("#toast-region").append(element);
  window.setTimeout(() => element.remove(), 3500);
}

async function api(url, options = {}) {
  const headers = { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) };
  if (options.method && options.method !== "GET") headers["x-csrf-token"] = state.csrfToken;
  const response = await fetch(url, { credentials: "same-origin", ...options, headers });
  let data;
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) {
    if (response.status === 401 && !url.includes("/auth/")) showLogin();
    throw new Error(data.error || "Permintaan gagal. Silakan coba lagi.");
  }
  return data;
}

function showLogin() {
  $("#app-view").classList.add("is-hidden");
  $("#login-view").classList.remove("is-hidden");
}

function showDashboard() {
  $("#login-view").classList.add("is-hidden");
  $("#app-view").classList.remove("is-hidden");
}

function formatDate(value) {
  if (!value) return "Tidak kedaluwarsa";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", year: "numeric" }).format(date);
}

function statusLabel(status) {
  return ({ ACTIVE: "Aktif", EXPIRED: "Expired", REVOKED: "Dicabut" })[status] || status;
}

function statusBadge(status) {
  return `<span class="status-pill status-${status.toLowerCase()}">${statusLabel(status)}</span>`;
}

function clientIdentity(name) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return `<span class="client-initial">${escapeHtml(initial)}</span><span class="cell-primary">${escapeHtml(name)}</span>`;
}

function setPage(page) {
  state.currentPage = page;
  $$(".page-section").forEach((section) => section.classList.toggle("is-hidden", section.id !== `page-${page}`));
  $$(".nav-link").forEach((button) => button.classList.toggle("is-active", button.dataset.page === page));
  const names = { overview: "Ringkasan", licenses: "Lisensi Pelanggan", applications: "Daftar Aplikasi" };
  $("#breadcrumb-current").textContent = names[page];
  if (page === "licenses") loadLicenses();
  if (page === "applications") loadApplications();
}

async function loadApplications() {
  const { applications } = await api("/api/apps");
  state.applications = applications;
  const selected = $("#global-app-filter").value;
  $("#global-app-filter").innerHTML = `<option value="">Semua Aplikasi</option>${applications.map((item) =>
    `<option value="${item.id}">${escapeHtml(item.app_name)}</option>`).join("")}`;
  $("#global-app-filter").value = selected && applications.some((item) => String(item.id) === selected) ? selected : "";
  renderAppCards();
  renderAppSummary();
}

function renderAppCards() {
  const grid = $("#applications-grid");
  $("#apps-empty").classList.toggle("is-hidden", state.applications.length > 0);
  grid.innerHTML = state.applications.map((application) => `
    <article class="application-card${application.is_active ? "" : " app-inactive"}">
      <div class="application-card-top"><span class="app-card-symbol">▦</span><button class="app-card-menu" data-action="edit-app" data-id="${application.id}" aria-label="Edit aplikasi">···</button></div>
      <h2 class="app-card-name">${escapeHtml(application.app_name)}</h2>
      <span class="app-code">${escapeHtml(application.app_code)}</span>
      <p class="app-description">${escapeHtml(application.description || "Belum ada deskripsi.")}</p>
      <div class="app-card-meta"><span>${application.is_active ? "● Aktif" : "○ Nonaktif"}</span><span><strong>${application.license_count}</strong> lisensi</span></div>
      <div class="app-card-actions">
        <button class="button button-quiet" data-action="config-app" data-id="${application.id}">Salin Config / Env</button>
        <button class="button button-quiet" data-action="toggle-app" data-id="${application.id}" data-active="${application.is_active}">${application.is_active ? "Nonaktifkan" : "Aktifkan"}</button>
        <button class="button button-quiet app-delete-button" data-action="delete-app" data-id="${application.id}">Hapus</button>
      </div>
    </article>`).join("");
}

function renderAppSummary() {
  const items = state.applications.slice(0, 4);
  $("#app-summary-list").innerHTML = items.length ? items.map((application) => `
    <div class="app-summary-row"><span class="app-mini-icon">▦</span><span class="app-summary-copy"><strong>${escapeHtml(application.app_name)}</strong><small>${escapeHtml(application.app_code)}</small></span><span class="app-summary-count">${application.license_count} lisensi</span></div>
  `).join("") : `<div class="empty-state"><p>Tambahkan aplikasi untuk memulai.</p></div>`;
}

async function loadDashboard() {
  const appId = $("#global-app-filter").value;
  const query = appId ? `?appId=${encodeURIComponent(appId)}` : "";
  const [{ stats }, { licenses }] = await Promise.all([
    api(`/api/dashboard${query}`),
    api(`/api/licenses${query ? `${query}&` : "?"}limit=6`)
  ]);
  $("#stat-apps").textContent = stats.applications;
  $("#stat-clients").textContent = stats.clients;
  $("#stat-active").textContent = stats.activeLicenses;
  $("#stat-expiring").textContent = stats.expiringLicenses;
  $("#stat-expired").textContent = stats.expiredLicenses;
  renderRecent(licenses.slice(0, 6));
}

function renderRecent(licenses) {
  $("#recent-license-rows").innerHTML = licenses.map((license) => `
    <tr>
      <td><div class="client-cell">${clientIdentity(license.client_name)}</div></td>
      <td><span class="app-pill">${escapeHtml(license.app_code)}</span></td>
      <td class="machine-cell">${escapeHtml(license.machine_id)}</td>
      <td><span class="plan-pill">${escapeHtml(license.plan_type)}</span></td>
      <td>${formatDate(license.expires_at)}</td>
      <td>${statusBadge(license.display_status)}</td>
    </tr>`).join("");
  $("#recent-empty").classList.toggle("is-hidden", licenses.length > 0);
  $(".recent-panel .table-wrap table").classList.toggle("is-hidden", licenses.length === 0);
}

async function loadLicenses() {
  const params = new URLSearchParams();
  const appId = $("#global-app-filter").value;
  if (appId) params.set("appId", appId);
  if ($("#license-status-filter").value) params.set("status", $("#license-status-filter").value);
  if ($("#license-search").value.trim()) params.set("search", $("#license-search").value.trim());
  const { licenses } = await api(`/api/licenses?${params}`);
  state.licenses = licenses;
  renderLicenses();
}

function renderLicenses() {
  const rows = state.licenses.map((license) => {
    const shortKey = license.license_key.slice(0, 12);
    const isRevoked = license.display_status === "REVOKED";
    const availableActions = [
      isRevoked ? "" : `<option value="copy-license">Salin key</option>`,
      isRevoked ? `<option value="reactivate-license">Aktifkan lisensi</option>` : "",
      `<option value="renew-license">${isRevoked ? "Renew & aktifkan" : "Renew lisensi"}</option>`,
      isRevoked ? "" : `<option value="revoke-license">Cabut lisensi</option>`,
      `<option value="delete-license">Hapus lisensi</option>`,
    ].join("");
    return `<tr class="license-row" data-license-id="${license.id}" tabindex="0" title="Klik untuk mengedit lisensi">
      <td><div class="client-cell">${clientIdentity(license.client_name)}<span class="license-key-short">${escapeHtml(shortKey)}…</span></div></td>
      <td><span class="app-pill">${escapeHtml(license.app_code)}</span></td>
      <td class="machine-cell">${escapeHtml(license.machine_id)}</td>
      <td><span class="plan-pill">${escapeHtml(license.plan_type)}</span></td>
      <td>${formatDate(license.expires_at)}</td>
      <td>${statusBadge(license.display_status)}</td>
      <td><div class="row-actions">
        <select class="action-select" data-license-id="${license.id}" aria-label="Aksi lisensi">
          <option value="" selected disabled>Aksi</option>
          ${availableActions}
        </select>
      </div></td>
    </tr>`;
  });
  $("#license-rows").innerHTML = rows.join("");
  $("#license-empty").classList.toggle("is-hidden", rows.length > 0);
  $(".license-table").classList.toggle("is-hidden", rows.length === 0);
  $("#license-count").textContent = `${rows.length} lisensi`;
}

function openModal(content) {
  const modal = $("#modal");
  modal.innerHTML = content;
  modal.classList.remove("confirm-dialog");
  modal.showModal();
}

$("#modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget || event.target.closest(".modal-cancel")) {
    event.currentTarget.close();
  }
});

function modalHeader(title, subtitle) {
  return `<div class="modal-heading"><div><h2>${title}</h2><p>${subtitle}</p></div><button type="button" class="modal-close-button modal-cancel" aria-label="Tutup">×</button></div>`;
}

function confirmAction({ title, message, confirmText = "Lanjutkan", danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (confirmed) => {
      if (settled) return;
      settled = true;
      $("#modal").close();
      resolve(confirmed);
    };
    openModal(`<div class="modal-content confirm-modal">${modalHeader(title, message)}
      <div class="modal-actions">
        <button type="button" class="secondary-button confirm-cancel">Batal</button>
        <button type="button" class="button ${danger ? "button-danger" : "button-primary"} confirm-submit">${escapeHtml(confirmText)}</button>
      </div></div>`);
    $("#modal").classList.add("confirm-dialog");
    $(".confirm-cancel").addEventListener("click", () => finish(false));
    $(".confirm-submit").addEventListener("click", () => finish(true));
    $("#modal").addEventListener("close", () => finish(false), { once: true });
  });
}

function openAppModal(application = null) {
  const editing = Boolean(application);
  openModal(`<div class="modal-content">${modalHeader(editing ? "Edit aplikasi" : "Tambah aplikasi", editing ? "Perbarui informasi aplikasi Anda." : "Aplikasi baru akan memiliki secret key unik otomatis.")}
    <form id="app-form" class="stack-form">
      ${editing ? "" : `<label>Kode aplikasi<input name="app_code" placeholder="CONTOH_APP" pattern="[A-Za-z][A-Za-z0-9_]*" maxlength="60" required></label>`}
      <label>Nama aplikasi<input name="app_name" maxlength="120" value="${escapeHtml(application?.app_name || "")}" placeholder="Nama tampilan aplikasi" required></label>
      <label>Deskripsi<textarea name="description" maxlength="1000" placeholder="Deskripsi singkat">${escapeHtml(application?.description || "")}</textarea></label>
      <p id="modal-error" class="form-error" role="alert"></p>
      <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Batal</button><button class="button button-primary" type="submit">${editing ? "Simpan perubahan" : "Tambah aplikasi"}</button></div>
    </form></div>`);
  $("#app-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const body = Object.fromEntries(formData.entries());
    try {
      if (editing) await api(`/api/apps/${application.id}`, { method: "PATCH", body: JSON.stringify(body) });
      else await api("/api/apps", { method: "POST", body: JSON.stringify(body) });
      $("#modal").close();
      await Promise.all([loadApplications(), loadDashboard()]);
      toast(editing ? "Aplikasi berhasil diperbarui." : "Aplikasi berhasil ditambahkan.");
    } catch (error) { $("#modal-error").textContent = error.message; }
  });
}

async function openConfigModal(id) {
  try {
    const { snippet } = await api(`/api/apps/${id}/config`);
    openModal(`<div class="modal-content">${modalHeader("Config aplikasi", "Salin snippet ini ke file .env proyek aplikasi Anda.")}
      <pre class="config-snippet">${escapeHtml(snippet)}</pre>
      <p class="modal-note">APP_SECRET bersifat rahasia. Simpan di server aplikasi dan jangan sertakan dalam kode frontend atau repository publik.</p>
      <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Tutup</button><button id="copy-config" class="button button-primary">Salin config</button></div></div>`);
    $("#copy-config").addEventListener("click", async () => {
      await navigator.clipboard.writeText(snippet);
      toast("Snippet config berhasil disalin.");
      $("#modal").close();
    });
  } catch (error) { toast(error.message, true); }
}

async function openGenerateModal() {
  try {
    const { clients } = await api("/api/clients");
    state.clients = clients;
    const activeApps = state.applications.filter((application) => application.is_active);
    if (!activeApps.length) {
      toast("Tambahkan dan aktifkan aplikasi terlebih dahulu.", true);
      setPage("applications");
      return;
    }
    openModal(`<div class="modal-content">${modalHeader("Generate lisensi", "Terbitkan license key untuk pelanggan Anda.")}
      <form id="license-form" class="stack-form">
        <div class="form-grid">
          <label>Aplikasi<select name="app_id" required>${activeApps.map((item) => `<option value="${item.id}" ${String(item.id) === $("#global-app-filter").value ? "selected" : ""}>${escapeHtml(item.app_name)}</option>`).join("")}</select></label>
          <label>Pelanggan<select id="client-select" name="client_id" required><option value="">Pilih pelanggan</option>${clients.map((item) => `<option value="${item.id}">${escapeHtml(item.client_name)}</option>`).join("")}</select></label>
        </div>
        <button type="button" id="toggle-customer-fields" class="customer-toggle">＋ Tambah pelanggan baru</button>
        <div id="customer-fields" class="customer-fields is-hidden">
          <span class="customer-fields-title">Data pelanggan baru</span>
          <label>Nama pelanggan<input name="client_name" maxlength="160" placeholder="Nama faskes / perusahaan"></label>
          <div class="form-grid">
            <label>Nama PIC<input name="pic_name" maxlength="120" placeholder="Nama penanggung jawab"></label>
            <label>Nomor WhatsApp<input name="no_wa" maxlength="40" placeholder="62812..."></label>
          </div>
          <label>Alamat<textarea name="alamat" maxlength="500" placeholder="Alamat pelanggan"></textarea></label>
        </div>
        <label>Machine ID<input name="machine_id" maxlength="200" placeholder="HW-XXXX-XXXX-XXXX" required></label>
        <div class="form-grid">
          <label>Paket lisensi<select id="plan-select" name="plan_type" required>
            <option value="TRIAL">Trial — 14 hari</option><option value="MONTHLY">Bulanan — 1 bulan</option>
            <option value="YEARLY">Tahunan — 1 tahun</option><option value="CUSTOM">Custom tanggal</option><option value="LIFETIME">Lifetime</option>
          </select></label>
          <label id="custom-expiry-label" class="is-hidden">Tanggal kedaluwarsa<input name="expires_at" type="datetime-local"></label>
        </div>
        <div class="form-grid"><label>Batas perangkat<input name="max_devices" type="number" min="1" max="10000" value="1" required></label><label>Catatan (opsional)<input name="notes" maxlength="1000" placeholder="Catatan internal"></label></div>
        <p id="modal-error" class="form-error" role="alert"></p>
        <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Batal</button><button class="button button-primary" type="submit">Buat license key</button></div>
      </form></div>`);
    $("#toggle-customer-fields").addEventListener("click", () => {
      const fields = $("#customer-fields");
      const opening = fields.classList.contains("is-hidden");
      fields.classList.toggle("is-hidden", !opening);
      $("#client-select").disabled = opening;
      $("#client-select").required = !opening;
      $("#toggle-customer-fields").textContent = opening ? "− Pilih pelanggan yang sudah ada" : "＋ Tambah pelanggan baru";
    });
    $("#plan-select").addEventListener("change", (event) => {
      const custom = event.target.value === "CUSTOM";
      $("#custom-expiry-label").classList.toggle("is-hidden", !custom);
      $("input[name=expires_at]").required = custom;
    });
    $("#license-form").addEventListener("submit", submitLicenseForm);
  } catch (error) { toast(error.message, true); }
}

function dateTimeLocalValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

async function editLicense(id) {
  const license = state.licenses.find((item) => String(item.id) === String(id));
  if (!license) return;
  try {
    const { clients } = await api("/api/clients");
    state.clients = clients;
    const selectedClient = clients.find((item) => String(item.id) === String(license.client_id)) || {};
    const availableApps = state.applications.filter(
      (application) => application.is_active || application.id === license.app_id,
    );
    const expiryValue = dateTimeLocalValue(license.expires_at);
    const isCustom = license.plan_type === "CUSTOM";
    openModal(`<div class="modal-content">${modalHeader("Edit lisensi", "Perubahan akan menerbitkan license key baru; key sebelumnya tidak berlaku.")}
      <form id="license-edit-form" class="stack-form" data-original-plan="${escapeHtml(license.plan_type)}" data-license-id="${license.id}">
        <div class="form-grid">
          <label>Aplikasi<select name="app_id" required>${availableApps.map((item) =>
            `<option value="${item.id}" ${String(item.id) === String(license.app_id) ? "selected" : ""}>${escapeHtml(item.app_name)}${item.is_active ? "" : " (Nonaktif)"}</option>`).join("")}</select></label>
          <label>Pelanggan<select name="client_id" required>${clients.map((item) =>
            `<option value="${item.id}" ${String(item.id) === String(license.client_id) ? "selected" : ""}>${escapeHtml(item.client_name)}</option>`).join("")}</select></label>
        </div>
        <div class="form-grid">
          <label>Nama pelanggan<input name="client_name" maxlength="160" value="${escapeHtml(selectedClient.client_name || license.client_name)}" required></label>
          <label>Nama PIC<input name="pic_name" maxlength="120" value="${escapeHtml(selectedClient.pic_name || "")}"></label>
          <label>Nomor WhatsApp<input name="no_wa" maxlength="40" value="${escapeHtml(selectedClient.no_wa || license.no_wa || "")}"></label>
          <label>Alamat<input name="alamat" maxlength="500" value="${escapeHtml(selectedClient.alamat || "")}"></label>
        </div>
        <label>Machine ID<input name="machine_id" maxlength="200" value="${escapeHtml(license.machine_id)}" required></label>
        <label>License key<input id="edit-license-key" value="${escapeHtml(license.license_key)}" readonly>
          <button type="button" id="copy-edit-license-key" class="text-button copy-key-button">Salin license key</button>
        </label>
        <div class="form-grid">
          <label>Paket lisensi<select id="edit-plan-select" name="plan_type" required>
            <option value="TRIAL" ${license.plan_type === "TRIAL" ? "selected" : ""}>Trial — 14 hari</option>
            <option value="MONTHLY" ${license.plan_type === "MONTHLY" ? "selected" : ""}>Bulanan — 1 bulan</option>
            <option value="YEARLY" ${license.plan_type === "YEARLY" ? "selected" : ""}>Tahunan — 1 tahun</option>
            <option value="CUSTOM" ${isCustom ? "selected" : ""}>Custom tanggal</option>
            <option value="LIFETIME" ${license.plan_type === "LIFETIME" ? "selected" : ""}>Lifetime</option>
          </select></label>
          <label id="edit-custom-expiry-label" class="${isCustom ? "" : "is-hidden"}">Tanggal kedaluwarsa<input name="expires_at" type="datetime-local" value="${expiryValue}" ${isCustom ? "required" : ""}></label>
        </div>
        <input type="hidden" name="original_expires_at" value="${expiryValue}">
        <div class="form-grid">
          <label>Batas perangkat<input name="max_devices" type="number" min="1" max="10000" value="${license.max_devices}" required></label>
          <label>Catatan (opsional)<input name="notes" maxlength="1000" value="${escapeHtml(license.notes || "")}"></label>
        </div>
        <p id="modal-error" class="form-error" role="alert"></p>
        <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Batal</button><button class="button button-primary" type="submit">Simpan perubahan</button></div>
      </form></div>`);
    $("#edit-plan-select").addEventListener("change", (event) => {
      const custom = event.target.value === "CUSTOM";
      $("#edit-custom-expiry-label").classList.toggle("is-hidden", !custom);
      $('input[name="expires_at"]').required = custom;
    });
    $('select[name="client_id"]').addEventListener("change", (event) => {
      const client = state.clients.find((item) => String(item.id) === event.target.value);
      if (!client) return;
      $('input[name="client_name"]').value = client.client_name || "";
      $('input[name="pic_name"]').value = client.pic_name || "";
      $('input[name="no_wa"]').value = client.no_wa || "";
      $('input[name="alamat"]').value = client.alamat || "";
    });
    $("#copy-edit-license-key").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("#edit-license-key").value);
        toast("License key berhasil disalin.");
      } catch {
        $("#edit-license-key").select();
        toast("Blok dan salin license key secara manual.", true);
      }
    });
    $("#license-edit-form").addEventListener("submit", submitLicenseEditForm);
  } catch (error) {
    toast(error.message, true);
  }
}

async function submitLicenseEditForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const body = Object.fromEntries(new FormData(form).entries());
  const originalExpiry = body.original_expires_at;
  delete body.original_expires_at;
  const planChanged = body.plan_type !== form.dataset.originalPlan;
  if (body.plan_type === "CUSTOM" && (planChanged || body.expires_at !== originalExpiry)) {
    const expiry = new Date(body.expires_at);
    if (Number.isNaN(expiry.getTime())) {
      $("#modal-error").textContent = "Tanggal kedaluwarsa tidak valid.";
      return;
    }
    body.expires_at = expiry.toISOString();
  } else {
    delete body.expires_at;
  }

  try {
    const { license } = await api(`/api/licenses/${form.dataset.licenseId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    $("#modal").close();
    await Promise.all([loadLicenses(), loadDashboard(), loadApplications()]);
    showGeneratedLicense(license, {
      title: "Lisensi diperbarui",
      subtitle: "Kirim license key baru kepada pelanggan. Key sebelumnya tidak berlaku.",
    });
    toast("Lisensi berhasil diperbarui.");
  } catch (error) {
    $("#modal-error").textContent = error.message;
  }
}

async function submitLicenseForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const body = Object.fromEntries(formData.entries());
  const addingCustomer = !$("#customer-fields").classList.contains("is-hidden");
  try {
    if (addingCustomer) {
      if (!body.client_name?.trim()) throw new Error("Nama pelanggan wajib diisi.");
      const { client } = await api("/api/clients", {
        method: "POST",
        body: JSON.stringify({ client_name: body.client_name, pic_name: body.pic_name, no_wa: body.no_wa, alamat: body.alamat })
      });
      body.client_id = client.id;
    }
    if (body.plan_type === "CUSTOM") body.expires_at = new Date(body.expires_at).toISOString();
    const { license } = await api("/api/licenses", { method: "POST", body: JSON.stringify(body) });
    await Promise.all([loadApplications(), loadDashboard()]);
    $("#modal").close();
    showGeneratedLicense(license);
    toast("Lisensi berhasil dibuat.");
  } catch (error) {
    const message = error instanceof RangeError ? "Tanggal kedaluwarsa tidak valid." : error.message;
    $("#modal-error").textContent = message;
  }
}

function showGeneratedLicense(license, { title = "Lisensi berhasil dibuat", subtitle = "License key telah terhubung ke aplikasi dan pelanggan." } = {}) {
  const expiry = license.expires_at ? formatDate(license.expires_at) : "Lifetime";
  openModal(`<div class="modal-content">${modalHeader(title, subtitle)}
    <div class="generated-key"><label>LICENSE KEY</label><div class="key-value">${escapeHtml(license.license_key)}</div></div>
    <div class="result-details"><span>Aplikasi<strong>${escapeHtml(license.app_name)}</strong></span><span>Machine ID<strong>${escapeHtml(license.machine_id)}</strong></span><span>Pelanggan<strong>${escapeHtml(license.client_name)}</strong></span><span>Berlaku sampai<strong>${escapeHtml(expiry)}</strong></span></div>
    <div class="result-actions result-actions-spaced"><button id="copy-license-result" class="button button-quiet">▣ Salin Key</button><button id="whatsapp-license" class="button button-primary">Kirim ke WhatsApp ↗</button></div></div>`);
  $("#copy-license-result").addEventListener("click", async () => {
    await navigator.clipboard.writeText(license.license_key);
    toast("License key berhasil disalin.");
  });
  $("#whatsapp-license").addEventListener("click", () => {
    const message = `Halo ${license.client_name}, berikut lisensi ${license.app_name} Anda.\n\nMachine ID: ${license.machine_id}\nMasa berlaku: ${expiry}\nLicense Key:\n${license.license_key}`;
    const phone = license.no_wa ? license.no_wa.replace(/\D/g, "") : "";
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  });
}

async function handleRenew(id) {
  const license = state.licenses.find((item) => String(item.id) === String(id));
  if (!license) return;
  const renewalPlan = license.plan_type === "CUSTOM" ? "CUSTOM" : license.plan_type;
  openModal(`<div class="modal-content">${modalHeader("Perpanjang lisensi", "Atur durasi perpanjangan dari masa berlaku lisensi saat ini.")}
    <form id="renew-license-form" class="stack-form" data-license-id="${license.id}">
      <div class="form-grid">
        <label>Paket lisensi
          <select id="renew-plan-select" name="renewal_plan" required>
            <option value="TRIAL" ${renewalPlan === "TRIAL" ? "selected" : ""}>Trial — 14 hari</option>
            <option value="MONTHLY" ${renewalPlan === "MONTHLY" ? "selected" : ""}>Bulanan — 1 bulan</option>
            <option value="YEARLY" ${renewalPlan === "YEARLY" ? "selected" : ""}>Tahunan — 1 tahun</option>
            <option value="CUSTOM" ${renewalPlan === "CUSTOM" ? "selected" : ""}>Custom tanggal</option>
            <option value="LIFETIME" ${renewalPlan === "LIFETIME" ? "selected" : ""}>Lifetime</option>
          </select>
        </label>
        <label id="renew-custom-expiry-label" class="${renewalPlan === "CUSTOM" ? "" : "is-hidden"}">Tanggal kedaluwarsa baru
          <input name="expires_at" type="datetime-local" ${renewalPlan === "CUSTOM" ? "required" : ""}>
        </label>
      </div>
      <p class="modal-note">Masa berlaku baru dihitung dari tanggal lisensi terakhir. Jika lisensi sudah kedaluwarsa, perhitungan dimulai dari hari ini.</p>
      <p id="modal-error" class="form-error" role="alert"></p>
      <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Batal</button><button type="submit" class="button button-primary">Perpanjang lisensi</button></div>
    </form></div>`);
  $("#renew-plan-select").addEventListener("change", (event) => {
    const custom = event.target.value === "CUSTOM";
    $("#renew-custom-expiry-label").classList.toggle("is-hidden", !custom);
    $('input[name="expires_at"]').required = custom;
  });
  $("#renew-license-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form).entries());
    try {
      if (body.renewal_plan === "CUSTOM") {
        const expiry = new Date(body.expires_at);
        if (Number.isNaN(expiry.getTime())) throw new Error("Tanggal kedaluwarsa tidak valid.");
        body.expires_at = expiry.toISOString();
      }
      const result = await api(`/api/licenses/${form.dataset.licenseId}/renew`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      await Promise.all([loadLicenses(), loadDashboard()]);
      openModal(`<div class="modal-content">${modalHeader("Lisensi diperpanjang", "Salin dan kirim license key terbaru kepada pelanggan.")}
        <div class="generated-key"><label>LICENSE KEY BARU</label><div class="key-value">${escapeHtml(result.license_key)}</div></div>
        <p class="modal-note">Berlaku sampai: <strong>${formatDate(result.expires_at)}</strong>. Key sebelumnya tidak lagi berlaku.</p>
        <div class="modal-actions"><button type="button" class="secondary-button modal-cancel">Tutup</button><button id="copy-renewed-key" class="button button-primary">Salin Key</button></div></div>`);
      $("#copy-renewed-key").addEventListener("click", async () => {
        await navigator.clipboard.writeText(result.license_key);
        toast("License key baru berhasil disalin.");
      });
    } catch (error) {
      $("#modal-error").textContent = error.message;
    }
  });
}

async function revokeLicense(id) {
  const confirmed = await confirmAction({
    title: "Cabut lisensi",
    message: "Akses aplikasi akan ditolak pada verifikasi berikutnya.",
    confirmText: "Cabut lisensi",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(`/api/licenses/${id}/revoke`, { method: "POST", body: "{}" });
    await Promise.all([loadLicenses(), loadDashboard()]);
    toast("Lisensi berhasil dicabut.");
  } catch (error) { toast(error.message, true); }
}

async function reactivateLicense(id) {
  const confirmed = await confirmAction({
    title: "Aktifkan lisensi",
    message: "Key lama akan kembali dapat digunakan.",
    confirmText: "Aktifkan",
  });
  if (!confirmed) return;
  try {
    await api(`/api/licenses/${id}/reactivate`, { method: "POST", body: "{}" });
    await Promise.all([loadLicenses(), loadDashboard()]);
    toast("Lisensi berhasil diaktifkan kembali.");
  } catch (error) { toast(error.message, true); }
}

async function deleteLicense(id) {
  const license = state.licenses.find((item) => String(item.id) === String(id));
  if (!license) return;
  const confirmed = await confirmAction({
    title: "Hapus lisensi",
    message: `Hapus lisensi ${license.client_name} secara permanen? Key ini langsung tidak dapat digunakan lagi.`,
    confirmText: "Hapus lisensi",
    danger: true,
  });
  if (!confirmed) return;
  try {
    await api(`/api/licenses/${id}`, { method: "DELETE" });
    await Promise.all([loadLicenses(), loadDashboard(), loadApplications()]);
    toast("Lisensi berhasil dihapus.");
  } catch (error) { toast(error.message, true); }
}

async function copyLicense(id) {
  const license = state.licenses.find((item) => String(item.id) === String(id));
  if (!license) return;
  try {
    await navigator.clipboard.writeText(license.license_key);
    toast("License key berhasil disalin.");
  } catch { toast("Tidak dapat mengakses clipboard. Periksa izin browser.", true); }
}

document.addEventListener("click", async (event) => {
  const licenseRow = event.target.closest(".license-row");
  if (licenseRow && !event.target.closest("[data-action], .action-select")) {
    editLicense(licenseRow.dataset.licenseId);
    return;
  }
  const pageButton = event.target.closest("[data-page]");
  if (pageButton) {
    setPage(pageButton.dataset.page);
    return;
  }
  const actionButton = event.target.closest("[data-action]");
  if (!actionButton) return;
  const { action, id } = actionButton.dataset;
  if (action === "generate") openGenerateModal();
  if (action === "add-app") openAppModal();
  if (action === "edit-app") {
    const application = state.applications.find((item) => String(item.id) === id);
    if (application) openAppModal(application);
  }
  if (action === "config-app") openConfigModal(id);
  if (action === "toggle-app") {
    const active = actionButton.dataset.active === "1";
    try {
      await api(`/api/apps/${id}`, { method: "PATCH", body: JSON.stringify({ is_active: active ? 0 : 1 }) });
      await loadApplications();
      toast(active ? "Aplikasi dinonaktifkan." : "Aplikasi diaktifkan.");
    } catch (error) { toast(error.message, true); }
  }
  if (action === "delete-app") {
    const confirmed = await confirmAction({
      title: "Hapus aplikasi",
      message: "Aplikasi yang sudah memiliki lisensi tidak dapat dihapus.",
      confirmText: "Hapus aplikasi",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api(`/api/apps/${id}`, { method: "DELETE" });
      await Promise.all([loadApplications(), loadDashboard()]);
      toast("Aplikasi berhasil dihapus.");
    } catch (error) { toast(error.message, true); }
  }
  if (action === "renew-license") handleRenew(id);
  if (action === "revoke-license") revokeLicense(id);
  if (action === "reactivate-license") reactivateLicense(id);
  if (action === "delete-license") deleteLicense(id);
  if (action === "copy-license") copyLicense(id);
});

document.addEventListener("change", (event) => {
  const select = event.target.closest(".action-select");
  if (!select) return;
  const action = select.value;
  const id = select.dataset.licenseId;
  select.value = "";
  if (action === "renew-license") handleRenew(id);
  if (action === "revoke-license") revokeLicense(id);
  if (action === "reactivate-license") reactivateLicense(id);
  if (action === "delete-license") deleteLicense(id);
  if (action === "copy-license") copyLicense(id);
});

document.addEventListener("keydown", (event) => {
  if ((event.key !== "Enter" && event.key !== " ") || event.target.closest("[data-action], .action-select")) return;
  const licenseRow = event.target.closest(".license-row");
  if (!licenseRow) return;
  event.preventDefault();
  editLicense(licenseRow.dataset.licenseId);
});

$("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("#login-error").textContent = "";
  const formData = new FormData(event.currentTarget);
  try {
    const data = await api("/api/auth/login", { method: "POST", body: JSON.stringify(Object.fromEntries(formData.entries())) });
    state.csrfToken = data.csrfToken;
    showDashboard();
    await initializeDashboard();
  } catch (error) { $("#login-error").textContent = error.message; }
});

$("#logout-button").addEventListener("click", async () => {
  try {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    showLogin();
  } catch (error) { toast(error.message, true); }
});

$("#global-app-filter").addEventListener("change", async () => {
  try {
    await loadDashboard();
    if (state.currentPage === "licenses") await loadLicenses();
  } catch (error) { toast(error.message, true); }
});

$("#license-status-filter").addEventListener("change", () => loadLicenses().catch((error) => toast(error.message, true)));
$("#license-search").addEventListener("input", () => {
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => loadLicenses().catch((error) => toast(error.message, true)), 250);
});

async function initializeDashboard() {
  try {
    await loadApplications();
    await Promise.all([loadDashboard(), loadLicenses()]);
    setPage("overview");
  } catch (error) { toast(error.message, true); }
}

async function initialize() {
  try {
    const sessionInfo = await api("/api/auth/session");
    state.csrfToken = sessionInfo.csrfToken;
    if (sessionInfo.authenticated) {
      showDashboard();
      await initializeDashboard();
    } else {
      showLogin();
    }
  } catch (error) {
    showLogin();
    $("#login-error").textContent = error.message;
  }
}

initialize();

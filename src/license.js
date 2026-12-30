const crypto = require("node:crypto");

function addCalendarDuration(date, months = 0, years = 0) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months + years * 12);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function getExpiry(planType, customExpiry, issuedAt) {
  switch (planType) {
    case "TRIAL":
      return new Date(issuedAt.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
    case "MONTHLY":
      return addCalendarDuration(issuedAt, 1).toISOString();
    case "YEARLY":
      return addCalendarDuration(issuedAt, 0, 1).toISOString();
    case "CUSTOM": {
      const expiry = new Date(customExpiry);
      if (!customExpiry || Number.isNaN(expiry.getTime()) || expiry <= issuedAt) {
        throw Object.assign(new Error("Tanggal kedaluwarsa kustom harus berada di masa depan."), { status: 400 });
      }
      return expiry.toISOString();
    }
    case "LIFETIME":
      return null;
    default:
      throw Object.assign(new Error("Paket lisensi tidak valid."), { status: 400 });
  }
}

function createLicenseKey(payload, secret) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function licenseStatus(license, now = Date.now()) {
  if (license.status === "REVOKED") return "REVOKED";
  if (license.expires_at && new Date(license.expires_at).getTime() <= now) return "EXPIRED";
  return license.status;
}

module.exports = { addCalendarDuration, getExpiry, createLicenseKey, licenseStatus };

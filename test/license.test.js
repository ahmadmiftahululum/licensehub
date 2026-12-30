const test = require("node:test");
const assert = require("node:assert/strict");
const { createLicenseKey, getExpiry, licenseStatus } = require("../src/license");

test("creates a deterministic HMAC license key", () => {
  const payload = { app_code: "TEST_APP", machine_id: "DEVICE-1" };
  const key = createLicenseKey(payload, "test-secret");
  assert.equal(key, createLicenseKey(payload, "test-secret"));
  assert.equal(key.split(".").length, 2);
});

test("rejects custom expiry in the past", () => {
  const issuedAt = new Date("2026-01-01T00:00:00.000Z");
  assert.throws(
    () => getExpiry("CUSTOM", "2025-12-31T23:59:59.000Z", issuedAt),
    (error) => error.status === 400,
  );
});

test("reports revoked and expired license status", () => {
  assert.equal(licenseStatus({ status: "REVOKED" }), "REVOKED");
  assert.equal(
    licenseStatus({ status: "ACTIVE", expires_at: "2025-01-01T00:00:00.000Z" }, Date.parse("2026-01-01")),
    "EXPIRED",
  );
});

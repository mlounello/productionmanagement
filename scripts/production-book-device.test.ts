import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error node test loader needs the extension
import { createDeviceValue, readDeviceValue, deviceCookieName } from "../lib/production-book-device.ts";

const project = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", person = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", secret = "x".repeat(40);
test("a fresh value reads back the person", () => {
  assert.equal(readDeviceValue(createDeviceValue(project, person, secret), project, secret)?.personId, person);
});
test("a different production, secret, or tampered value is rejected", () => {
  const value = createDeviceValue(project, person, secret);
  assert.equal(readDeviceValue(value, "cccccccc-cccc-4ccc-8ccc-cccccccccccc", secret), null);
  assert.equal(readDeviceValue(value, project, "y".repeat(40)), null);
  assert.equal(readDeviceValue(value.replace(person, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"), project, secret), null);
  assert.equal(readDeviceValue("garbage", project, secret), null);
  assert.equal(readDeviceValue(undefined, project, secret), null);
});
test("it expires after 120 days", () => {
  const value = createDeviceValue(project, person, secret, 0);
  assert.equal(readDeviceValue(value, project, secret, 119 * 86400000)?.personId, person);
  assert.equal(readDeviceValue(value, project, secret, 121 * 86400000), null);
});
test("cookie names are per production", () => assert.match(deviceCookieName(project), /^pb_dev_[0-9a-f]{16}$/));
test("the issue time is recoverable so revocations after it can be detected", () => {
  const now = Date.UTC(2027, 0, 1);
  const read = readDeviceValue(createDeviceValue(project, person, secret, now), project, secret, now);
  assert.equal(read?.issuedAt, Math.floor(now / 1000) * 1000);
});

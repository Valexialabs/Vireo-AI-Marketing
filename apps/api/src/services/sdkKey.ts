// The workspace SDK key used by the browser SDK and server-to-server calls.
import { randomBytes } from "node:crypto";
import { getSetting, setSetting } from "@vireo/db";

export function sdkKey(): string {
  let key = getSetting("sdk_key");
  if (!key) {
    key = `vk_${randomBytes(12).toString("hex")}`;
    setSetting("sdk_key", key);
  }
  return key;
}

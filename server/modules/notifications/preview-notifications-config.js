export function previewSubscriptionNotificationsEnabled(environment = process.env) {
  return environment.NODE_ENV === "development"
    && environment.ROLLAPP_DATABASE_INITIALIZATION === "verify"
    && environment.ROLLAPP_PREVIEW_SUBSCRIPTION_NOTIFICATIONS === "true";
}

export function isLoopbackPreviewRequest(req) {
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
  const localAddresses = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
  return localHost.test(req.get("host") || "") && localAddresses.includes(req.socket?.remoteAddress);
}

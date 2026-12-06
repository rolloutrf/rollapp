export const PROFILE_COMMERCE_FEATURES = Object.freeze([
  "finance", "transfers", "fundraisers", "certificates", "marketplace",
]);

export function isCommerceFeatureEnabled(account, feature) {
  return account == null || account.commercePreferences?.[feature] === true;
}

process.env.LOGIN_RATE_LIMIT_MAX = process.env.LOGIN_RATE_LIMIT_MAX || "1000";
if (typeof jest !== "undefined") {
  jest.setTimeout(60000);
}

class PlanLimitError extends Error {
  constructor(resource) {
    super(`The current plan limit for ${resource} has been reached.`);
    this.name = "PlanLimitError";
    this.statusCode = 403;
  }
}

function assertPlanLimit(limit, currentCount, resource) {
  if (!Number.isInteger(limit) || limit < -1) {
    throw new Error(`The plan has an invalid ${resource} limit.`);
  }
  if (limit !== -1 && currentCount >= limit) {
    throw new PlanLimitError(resource);
  }
}

module.exports = { PlanLimitError, assertPlanLimit };

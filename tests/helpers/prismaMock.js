const models = {};
const prismaModels = new Set([
  "user",
  "task",
  "project",
  "projectUser",
  "taskUser",
  "comment",
  "notification",
  "plan",
  "subscription",
  "payment",
  "subscriptionHistory",
]);

module.exports = new Proxy(models, {
  get(target, modelName) {
    if (modelName === "$transaction") {
      if (!Object.prototype.hasOwnProperty.call(target, modelName)) {
        target[modelName] = jest.fn((operation) =>
          typeof operation === "function"
            ? operation(module.exports)
            : Promise.all(operation),
        );
      }
      return target[modelName];
    }

    if (!prismaModels.has(modelName)) {
      throw new Error(`Unknown Prisma model: ${String(modelName)}`);
    }

    if (!Object.prototype.hasOwnProperty.call(target, modelName)) {
      target[modelName] = new Proxy(
        {},
        {
          get(model, methodName) {
            if (!Object.prototype.hasOwnProperty.call(model, methodName)) {
              model[methodName] = jest.fn();
            }
            return model[methodName];
          },
        },
      );
    }

    return target[modelName];
  },
});

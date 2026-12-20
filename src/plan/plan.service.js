function formatLimit(limit, label) {
  return limit === -1 ? `Unlimited ${label}` : `${limit} ${label}`;
}

function serializePlan(plan) {
  const durationUnit = plan.billingCycle === "YEARLY" ? "year" : "month";

  return {
    id: plan.id,
    name: plan.name,
    price: plan.price,
    currency: "INR",
    billingCycle: plan.billingCycle,
    duration: { value: 1, unit: durationUnit },
    features: [
      formatLimit(plan.maxProjects, "projects"),
      formatLimit(plan.maxMembers, "members per project"),
      formatLimit(plan.maxTasks, "tasks"),
    ],
    maxProjects: plan.maxProjects,
    maxMembers: plan.maxMembers,
    maxTasks: plan.maxTasks,
    limits: {
      projects: plan.maxProjects,
      membersPerProject: plan.maxMembers,
      tasks: plan.maxTasks,
    },
    isActive: plan.isActive,
  };
}

module.exports = { serializePlan };

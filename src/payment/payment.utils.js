class PaymentServiceError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "PaymentServiceError";
    this.statusCode = statusCode;
  }
}

function addBillingCycle(startDate, billingCycle) {
  const endDate = new Date(startDate);
  const dayOfMonth = endDate.getDate();
  endDate.setDate(1);

  if (billingCycle === "YEARLY") {
    endDate.setFullYear(endDate.getFullYear() + 1);
  } else {
    endDate.setMonth(endDate.getMonth() + 1);
  }

  const lastDayOfMonth = new Date(
    endDate.getFullYear(),
    endDate.getMonth() + 1,
    0,
  ).getDate();
  endDate.setDate(Math.min(dayOfMonth, lastDayOfMonth));
  return endDate;
}

module.exports = { PaymentServiceError, addBillingCycle };

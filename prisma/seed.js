const { PrismaClient } = require('@prisma/client')
const { PrismaPg } = require('@prisma/adapter-pg')
const { Pool } = require('pg')
require('dotenv').config()

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const adapter = new PrismaPg(pool)
const prisma = new PrismaClient({ adapter })

async function main() {
  const plans = [
    {
      name: 'GO',
      price: 0,
      billingCycle: 'MONTHLY',
      maxProjects: 3,
      maxMembers: 5,
      maxTasks: 1500,
    },
    {
      name: 'PRO',
      price: 399,
      billingCycle: 'MONTHLY',
      maxProjects: 20,
      maxMembers: 10,
      maxTasks: 3000,
    },
    {
      name: 'PREMIUM',
      price: 799,
      billingCycle: 'MONTHLY',
      maxProjects: -1,
      maxMembers: -1,
      maxTasks: -1,
    },
  ]

  await prisma.$transaction(async (tx) => {
    let goPlan

    for (const plan of plans) {
      const savedPlan = await tx.plan.upsert({
        where: { name: plan.name },
        update: {
          price: plan.price,
          billingCycle: plan.billingCycle,
          maxProjects: plan.maxProjects,
          maxMembers: plan.maxMembers,
          maxTasks: plan.maxTasks,
          isActive: true,
        },
        create: plan,
      })

      if (plan.name === 'GO') goPlan = savedPlan
      console.log(`Seeded plan: ${plan.name}`)
    }

    const legacyFreePlan = await tx.plan.findUnique({
      where: { name: 'FREE' },
      select: { id: true },
    })

    if (legacyFreePlan) {
      const migrated = await tx.subscription.updateMany({
        where: { planId: legacyFreePlan.id },
        data: {
          planId: goPlan.id,
          status: 'ACTIVE',
          startDate: new Date(),
          endDate: null,
          currentPaymentId: null,
          razorpayOrderId: null,
          razorpayPaymentId: null,
          razorpaySignature: null,
        },
      })
      await tx.plan.update({
        where: { id: legacyFreePlan.id },
        data: { isActive: false },
      })
      console.log(`Moved ${migrated.count} FREE subscriptions to GO.`)
    }
  })
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(async () => {
    await prisma.$disconnect()
    await pool.end()
  })
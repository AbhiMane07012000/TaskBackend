const prisma = require('../../config/db');
const { serializePlan } = require('./plan.service');

/**
 * @swagger
 * tags:
 *   name: Plans
 *   description: Plan for Subscription
*/


/**
 * @swagger
 * /api/plans:
 *   get:
 *     summary: Get all active plans
 *     description: Fetch all active subscription plans sorted by price in ascending order.
 *     tags:
 *       - Plans
 *     responses:
 *       200:
 *         description: Successfully fetched active plans
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: success
 *                 data:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id:
 *                         type: string
 *                       name:
 *                         type: string
 *                         enum: [GO, PRO, PREMIUM]
 *                       price:
 *                         type: number
 *                       currency:
 *                         type: string
 *                         example: INR
 *                       billingCycle:
 *                         type: string
 *                         enum: [MONTHLY, YEARLY]
 *                       duration:
 *                         type: object
 *                       features:
 *                         type: array
 *                         items:
 *                           type: string
 *                       limits:
 *                         type: object
 *       500:
 *         description: Failed to fetch plans
 */
const getPlans = async(req,res) =>{

    try{

        const plans = await prisma.plan.findMany({
            where:{
                isActive:true
            },
            orderBy:{
                price:'asc'
            }
        });


        res.status(200).json({
            status:"success",
            data:plans.map(serializePlan)
        })

    } catch(error){
        console.error("Failed to fetch plans.", error);
        res.status(500).json({
            status:"failed",
            message:"Failed to fetch plans."
        })
    }


};

module.exports={
    getPlans
}
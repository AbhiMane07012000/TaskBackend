const prisma = require('../../config/db');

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
            data:plans
        })

    } catch(error){
        res.status(500).json({
            status:"failed",
            message:"Failed to fetch Plan",
            error:error.message
        })
    }


};

module.exports={
    getPlans
}
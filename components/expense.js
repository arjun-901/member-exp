const model = require('../model/schema')
const validator = require('../helper/validation');
const logger = require('../helper/logger');
const gorupDAO = require('./group')

const applyExpenseSplit = async (expense) => {
    const group = await model.Group.findOne({ _id: expense.groupId })
    if (!group) {
        const err = new Error('Invalid Group Id')
        err.status = 400
        throw err
    }

    group.groupTotal += expense.expenseAmount
    if (!group.split[0]) group.split[0] = {}
    if (!group.split[0][expense.expenseOwner]) group.split[0][expense.expenseOwner] = 0

    let expensePerMember = 0
    if (expense.expenseSplitType === 'custom') {
        const splitObj = expense.expenseSplit || {}
        const amountKeys = Object.keys(splitObj)
        for (const user of expense.expenseMembers) {
            if (!splitObj.hasOwnProperty(user)) {
                const err = new Error('Custom split must include every member')
                err.status = 400
                throw err
            }
            if (!group.split[0][user]) group.split[0][user] = 0
            group.split[0][user] -= splitObj[user]
        }
        expensePerMember = Math.round((expense.expenseAmount / expense.expenseMembers.length + Number.EPSILON) * 100) / 100
    } else {
        expensePerMember = Math.round((expense.expenseAmount / expense.expenseMembers.length + Number.EPSILON) * 100) / 100
        for (const user of expense.expenseMembers) {
            if (!group.split[0][user]) group.split[0][user] = 0
            group.split[0][user] -= expensePerMember
        }
    }

    group.split[0][expense.expenseOwner] += expense.expenseAmount

    let bal = 0
    for (const val of Object.entries(group.split[0])) {
        bal += val[1]
    }
    group.split[0][expense.expenseOwner] -= bal
    group.split[0][expense.expenseOwner] = Math.round((group.split[0][expense.expenseOwner] + Number.EPSILON) * 100) / 100;

    return await model.Group.updateOne({ _id: expense.groupId }, group)
}

/*
Add Expense function
This function is used to add expense to the group 
Accepts: Group ID not null group ID exist in the DB
         Expense Name - Not Null
         Expense Desc - max 100 limit
         Expense Amount not null
         Expense Owner - not null --member in the Group Expense Members not null members in the Group
         Auto-Generate Expense ID - Auto generated and stored in the database
*/

exports.addExpense = async (req, res) => {
    try {
        var expense = req.body;
        var group = await model.Group.findOne({
            _id: expense.groupId
        })
        if (!group) {
            var err = new Error("Invalid Group Id")
            err.status = 400
            throw err
        }
        if (validator.notNull(expense.expenseName) &&
            validator.notNull(expense.expenseAmount) &&
            validator.notNull(expense.expenseOwner) &&
            validator.notNull(expense.expenseMembers) &&
            validator.notNull(expense.expenseDate)) {
            var ownerValidation = await validator.groupUserValidation(expense.expenseOwner, expense.groupId)
            if (!ownerValidation) {
                var err = new Error("Please provide a valid group owner")
                err.status = 400
                throw err
            }
            for (var user of expense.expenseMembers) {
                var memberValidation = await validator.groupUserValidation(user, expense.groupId)
                if (!memberValidation) {
                    var err = new Error("Please ensure the members exist in the group")
                    err.status = 400
                    throw err
                }
            }

            expense.expenseCurrency = group.groupCurrency
            expense.expenseSplitType = expense.expenseSplitType || 'equal'
            expense.expenseSplit = expense.expenseSplit || {}
            expense.expenseStatus = 'pending'
            expense.expensePerMember = Math.round((expense.expenseAmount / expense.expenseMembers.length + Number.EPSILON) * 100) / 100

            if (expense.expenseSplitType === 'custom') {
                const totalSplit = Object.values(expense.expenseSplit || {}).reduce((sum, val) => sum + val, 0)
                if (Math.round((totalSplit + Number.EPSILON) * 100) / 100 !== Math.round((expense.expenseAmount + Number.EPSILON) * 100) / 100) {
                    const err = new Error('Custom split values must sum to expense amount')
                    err.status = 400
                    throw err
                }
            }

            var newExp = new model.Expense(expense)
            var newExpense = await model.Expense.create(newExp)

            res.status(200).json({
                status: "Success",
                message: "New expense created and pending approval",
                Id: newExpense._id
            })
        }
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

exports.approveExpense = async (req, res) => {
    try {
        const expense = await model.Expense.findOne({ _id: req.body.id })
        if (!expense) {
            const err = new Error('Invalid Expense Id')
            err.status = 400
            throw err
        }

        const group = await model.Group.findOne({ _id: expense.groupId })
        if (!group || group.groupOwner !== req.user) {
            const err = new Error('Only group owner can approve expenses')
            err.status = 403
            throw err
        }
        if (expense.expenseStatus === 'approved') {
            return res.status(200).json({ status: 'Success', message: 'Expense already approved' })
        }
        if (expense.expenseStatus === 'rejected') {
            const err = new Error('Cannot approve a rejected expense')
            err.status = 400
            throw err
        }

        await model.Expense.updateOne({ _id: expense._id }, {
            $set: {
                expenseStatus: 'approved',
                approvedBy: req.user,
                approvedAt: new Date()
            }
        })

        const update_response = await applyExpenseSplit(expense)
        res.status(200).json({
            status: 'Success',
            message: 'Expense approved',
            splitUpdateResponse: update_response
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

exports.rejectExpense = async (req, res) => {
    try {
        const expense = await model.Expense.findOne({ _id: req.body.id })
        if (!expense) {
            const err = new Error('Invalid Expense Id')
            err.status = 400
            throw err
        }

        const group = await model.Group.findOne({ _id: expense.groupId })
        if (!group || group.groupOwner !== req.user) {
            const err = new Error('Only group owner can reject expenses')
            err.status = 403
            throw err
        }
        if (expense.expenseStatus === 'approved') {
            const err = new Error('Cannot reject an approved expense')
            err.status = 400
            throw err
        }

        await model.Expense.updateOne({ _id: expense._id }, {
            $set: {
                expenseStatus: 'rejected',
                rejectedBy: req.user,
                rejectedAt: new Date()
            }
        })

        res.status(200).json({
            status: 'Success',
            message: 'Expense rejected'
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

/*
Edit Expense function
This function is used to edit the previously added expense to the group
Accepts: Group ID not null group ID exist in the DB 
         Expense ID not null expense ID exist in the DB for the perticular group
         Expense Name Not Null
         Expense Desc max 100 limit Expense Amount not null
         Expense Owner - not null --member in the DB
         Expense Members not null members in the DB
*/
exports.editExpense = async (req, res) => {
    try {
        var expense = req.body
        var oldExpense = await model.Expense.findOne({
            _id: expense.id
        })
        if (!oldExpense || expense.id == null ||
            oldExpense.groupId != expense.groupId
        ) {
            var err = new Error("Invalid Expense Id")
            err.status = 400
            throw err
        }

        if (validator.notNull(expense.expenseName) &&
            validator.notNull(expense.expenseAmount) &&
            validator.notNull(expense.expenseOwner) &&
            validator.notNull(expense.expenseMembers)&& 
            validator.notNull(expense.expenseDate)) {
            var ownerValidation = await validator.groupUserValidation(expense.expenseOwner, expense.groupId)
            if (!ownerValidation) {
                var err = new Error("Please provide a valid group owner")
                err.status = 400
                throw err
            }
            for (var user of expense.expenseMembers) {
                var memberValidation = await validator.groupUserValidation(user, expense.groupId)
                if (!memberValidation) {
                    var err = new Error("Please ensure the members exist in the group")
                    err.status = 400
                    throw err
                }
            }

            const wasApproved = oldExpense.expenseStatus === 'approved'
            if (wasApproved) {
                await gorupDAO.clearSplit(oldExpense.groupId, oldExpense.expenseAmount, oldExpense.expenseOwner, oldExpense.expenseMembers)
            }

            const updatedExpenseData = {
                groupId: expense.groupId,
                expenseName: expense.expenseName,
                expenseDescription: expense.expenseDescription,
                expenseAmount: expense.expenseAmount,
                expenseOwner: expense.expenseOwner,
                expenseMembers: expense.expenseMembers,
                expensePerMember: Math.round((expense.expenseAmount / expense.expenseMembers.length + Number.EPSILON) * 100) / 100,
                expenseType: expense.expenseType,
                expenseDate: expense.expenseDate,
                expenseSplitType: expense.expenseSplitType || oldExpense.expenseSplitType,
                expenseSplit: expense.expenseSplit || oldExpense.expenseSplit
            }

            const expenseUpdate = await model.Expense.updateOne({
                _id: req.body.id
            }, {
                $set: updatedExpenseData
            })

            if (wasApproved) {
                await applyExpenseSplit({
                    ...oldExpense.toObject(),
                    ...updatedExpenseData
                })
            }

            res.status(200).json({
                status: "Success",
                message: "Expense Edited",
                response: expenseUpdate
            })
        }
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

/*
Delete Expense function
This function is used to deted the expense added to the group
Accepts: Group ID not null group ID exist in the DB 
         Expense ID not null expense ID exist in the DB for the perticular group
*/
exports.deleteExpense = async (req, res) => {
    try {
        var expense = await model.Expense.findOne({
            _id: req.body.id
        })
        if (!expense) {
            var err = new Error("Invalid Expense Id")
            err.status = 400
            throw err
        }

        if (expense.expenseStatus === 'approved') {
            await gorupDAO.clearSplit(expense.groupId, expense.expenseAmount, expense.expenseOwner, expense.expenseMembers)
        }

        var deleteExp = await model.Expense.deleteOne({
            _id: req.body.id
        })

        res.status(200).json({
            status: "Success",
            message: "Expense deleted",
            response: deleteExp
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


/*
View Individual Expense
This function is used to view individual expenses based on the expense ID 
Accepts: Expense Id
Returns: Json with the expense details
*/

exports.viewExpense = async (req, res) => {
    try {
        var expense = await model.Expense.findOne({
            _id: req.body.id
        })
        if (expense.length == 0) {
            var err = new Error("No expense present for the Id")
            err.status = 400
            throw err
        }
        res.status(200).json({
            status: "Success",
            expense: expense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

/*
View Group Expense function
This function is used to view all the group expense
Accepts: Group Id
Returns: Json with all the expense record and the total expense amount for the group
*/
exports.viewGroupExpense = async (req, res) => {
    try {
        const match = {
            groupId: req.body.id,
            expenseStatus: req.body.status || 'approved'
        }
        var groupExpense = await model.Expense.find(match).sort({
            expenseDate: -1 //to get the newest first 
        })
        if (groupExpense.length == 0) {
            var err = new Error("No expense present for the group")
            err.status = 400
            throw err
        }
        var totalAmount = 0
        for (var expense of groupExpense) {
            totalAmount += expense['expenseAmount']
        }
        res.status(200).json({
            status: "Success",
            expense: groupExpense,
            total: totalAmount
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

exports.viewGroupPendingExpenses = async (req, res) => {
    try {
        var groupExpense = await model.Expense.find({
            groupId: req.body.id,
            expenseStatus: 'pending'
        }).sort({ expenseDate: -1 })
        if (groupExpense.length == 0) {
            var err = new Error("No pending expense present for the group")
            err.status = 400
            throw err
        }
        res.status(200).json({
            status: "Success",
            expense: groupExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

/*
User Expense function
This function is used to find all the expense a user is involved in
Accepts user email Id
returns: Expenses
*/
exports.viewUserExpense = async (req, res) => {
    try {
        validator.notNull(req.body.user)
        var userExpense = await model.Expense.find({
            expenseMembers: req.body.user,
            expenseStatus: 'approved'
        }).sort({
            expenseDate: -1 //to get the newest first 
        })
        if (userExpense.length == 0) {
            var err = new Error("No expense present for the user")
            err.status = 400
            throw err
        }
        var totalAmount = 0
        for (var expense of userExpense) {
            totalAmount += expense['expensePerMember']
        }
        res.status(200).json({
            status: "Success",
            expense: userExpense,
            total: totalAmount
        })

    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}

/*
Recent User Expenses function
This function is used to return the latest 5 expenses a user is involved in 
Accepts : user email id - check in db if user is present 
Returns : top 5 most resent expense user is a expenseMember in all the groups  
*/
exports.recentUserExpenses = async (req, res) => {
    try {
        var recentExpense = await model.Expense.find({
            expenseMembers: req.body.user
        }).sort({
            $natural: -1 //to get the newest first 
        }).limit(5); //to get the top 5 
        if (recentExpense.length == 0) {
            var err = new Error("No expense present for the user")
            err.status = 400
            throw err
        }
        res.status(200).json({
            status: "Success",
            expense: recentExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


/*
Category wise group expense calculator function 
This function is used to retuen the expense spend on each category in a group 
Accepts : groupID 
Returns : Each category total exp (group as whole)
*/
exports.groupCategoryExpense = async (req, res) => {
    try {
        var categoryExpense = await model.Expense.aggregate([{
                $match: {
                    groupId: req.body.id
                }
            },
            {
                $group: {
                    _id: "$expenseCategory",
                    amount: {
                        $sum: "$expenseAmount"
                    }
                }
            },{ $sort : {"_id" : 1 } }
        ])

        res.status(200).json({
            status: "success",
            data: categoryExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


/*
Group Monthly Expense Function 
This function is used to get the monthly amount spend in a group 
Accepts : group Id 
Returns : Expense per month (current year)
*/
exports.groupMonthlyExpense = async (req, res) => {
    try {
        var monthlyExpense = await model.Expense.aggregate([{
                $match: {
                    groupId: req.body.id
                }
            },
            {
                $group: {
                    _id: {
                        month: {
                            $month: "$expenseDate"
                        },
                        year: {
                            $year: "$expenseDate"
                        }
                    },
                    amount: {
                        $sum: "$expenseAmount"
                    }
                }
            },
            { $sort : {"_id.month" : 1 } }
        ])
        res.status(200).json({
            status: "success",
            data: monthlyExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


new Date(new Date().setMonth(new Date().getMonth() - 5))
/*
Group Daily Expense Function 
This function is used to get the dailyly amount spend in a group 
Accepts : group Id 
Returns : Expense per day (current year)
*/
exports.groupDailyExpense = async (req, res) => {
    try {
        var dailyExpense = await model.Expense.aggregate([{
                $match: { groupId: req.body.id,
                expenseDate: {
                    $gte: new Date(new Date().setMonth(new Date().getMonth() - 1)), 
                    $lte: new Date()}             
                }
            },
            {
                $group: {
                    _id: {
                        date: {
                            $dayOfMonth: "$expenseDate"
                        },
                        month: {
                            $month: "$expenseDate"
                        },
                        year: {
                            $year: "$expenseDate"
                        }
                    },
                    amount: {
                        $sum: "$expenseAmount"
                    }
                }
            },
            { $sort : {"_id.month" :1, "_id.date" : 1  } }
        ])
        res.status(200).json({
            status: "success",
            data: dailyExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}




/*
Category wise user expense calculator function 
This function is used to retuen the expense spend on each category for a user
Accepts : emailID
Returns : Each category total exp (individaul Expense)
*/
exports.userCategoryExpense = async (req, res) => {
    try {
        var categoryExpense = await model.Expense.aggregate([{
                $match: {
                    expenseMembers: req.body.user
                }
            },
            {
                $group: {
                    _id: "$expenseCategory",
                    amount: {
                        $sum: "$expensePerMember"
                    }
                }
            },{ $sort : {"_id" : 1 } }
        ])

        res.status(200).json({
            status: "success",
            data: categoryExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


/*
User Monthly Expense Function 
This function is used to get the monthly amount spend by a user
Accepts : Email Id 
Returns : Expense per month
*/
exports.userMonthlyExpense = async (req, res) => {
    try {
        var monthlyExpense = await model.Expense.aggregate([{
                $match: {
                    expenseMembers: req.body.user
                }
            },
            {
                $group: {
                    _id: {
                        month: {
                            $month: "$expenseDate"
                        },
                        year: {
                            $year: "$expenseDate"
                        }
                    },
                    amount: {
                        $sum: "$expensePerMember"
                    }
                }
            },
            { $sort : {"_id.month" : 1 } }
        ])
        res.status(200).json({
            status: "success",
            data: monthlyExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}


/*
User Daily Expense Function 
This function is used to get the daily amount spend by a user
Accepts : Email Id 
Returns : Expense per month
*/
exports.userDailyExpense = async (req, res) => {
    try {
        var dailyExpense = await model.Expense.aggregate([{
                $match: {
                    expenseMembers: req.body.user,
                    expenseDate: {
                        $gte: new Date(new Date().setMonth(new Date().getMonth() - 1)), 
                        $lte: new Date()}
                }
            },
            {
                $group: {
                    _id: {
                        date: {
                            $dayOfMonth: "$expenseDate"
                        },
                        month: {
                            $month: "$expenseDate"
                        },
                        year: {
                            $year: "$expenseDate"
                        }
                    },
                    amount: {
                        $sum: "$expensePerMember"
                    }
                }
            },
            { $sort : {"_id.month" :1, "_id.date" : 1  } }
        ])
        res.status(200).json({
            status: "success",
            data: dailyExpense
        })
    } catch (err) {
        logger.error(`URL : ${req.originalUrl} | staus : ${err.status} | message: ${err.message}`)
        res.status(err.status || 500).json({
            message: err.message
        })
    }
}
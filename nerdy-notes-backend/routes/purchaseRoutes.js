const router = require('express').Router();
const auth = require('../middlewares/authMiddleware');
// Premium is coming soon. Never grant access based on a client-supplied price.
// Preserve historical receipts for reconciliation. A verified payment flow is required
// before enabling new purchases.
router.post('/buy', auth, (req,res) => res.status(403).json({message:'Payment verification is unavailable. No payment was taken.'}));
module.exports = router;

const asyncHandler = require('express-async-handler');
// O cliente não troca números: fica com os que foram sorteados no pedido.
// (A troca manual continua existindo só no painel do admin.)
const Quota = require('../models/Quota');
const Raffle = require('../models/Raffle');

// @desc    Números do usuário logado, agrupados por rifa.
//          `numbers` = pagos (sold); `pendingNumbers` = reservados aguardando pagamento.
// @route   GET /api/auth/my-numbers
// @access  Private
const getMyNumbers = asyncHandler(async (req, res) => {
    const quotas = await Quota.find({
        ownerId: req.user._id,
        status: { $in: ['sold', 'reserved'] },
    })
        .sort({ number: 1 })
        .populate('raffleId', 'title status isActive winningNumber drawnAt');

    const groups = new Map();

    for (const quota of quotas) {
        if (!quota.raffleId) continue; // rifa excluída

        const key = String(quota.raffleId._id);
        if (!groups.has(key)) {
            groups.set(key, {
                id: key,
                raffleTitle: quota.raffleId.title,
                quotas: 0,
                numbers: [],
                pendingNumbers: [],
                date: quota.updatedAt || quota.createdAt,
                // Número sorteado da rifa (para destacar se o cliente ganhou)
                winningNumber: quota.raffleId.winningNumber || null,
                raffleStatus: Raffle.phaseOf(quota.raffleId),
                drawnAt: quota.raffleId.drawnAt || null,
            });
        }

        const group = groups.get(key);
        if (quota.status === 'sold') {
            group.numbers.push(quota.number);
            group.quotas += 1;
        } else {
            group.pendingNumbers.push(quota.number);
        }

        const when = quota.updatedAt || quota.createdAt;
        if (when > group.date) group.date = when;
    }

    res.json(Array.from(groups.values()));
});

module.exports = { getMyNumbers };

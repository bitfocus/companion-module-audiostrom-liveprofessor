const ROTARY_COUNT = 128
function rotaryCount(config) {
	const value = Number(config?.rotaryCount ?? ROTARY_COUNT)
	return Number.isFinite(value) ? Math.min(ROTARY_COUNT, Math.max(4, Math.trunc(value))) : 4
}
module.exports = { ROTARY_COUNT, rotaryCount }

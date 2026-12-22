const { ROTARY_COUNT } = require('./rotaries')
module.exports = [
	function (context, props) {
		// This is a placeholder than now cannot be used/removed
		return {
			updatedConfig: null,
			updatedActions: [],
			updatedFeedbacks: [],
		}
	},
	// Older builds allowed high IDs without an explicit count. Never rewrite page actions.
	function (context, { config }) {
		return {
			updatedConfig: config && config.rotaryCount == null ? { ...config, rotaryCount: ROTARY_COUNT } : null,
			updatedActions: [],
			updatedFeedbacks: [],
		}
	},
]

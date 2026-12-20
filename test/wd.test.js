const test = require('node:test')
const assert = require('node:assert/strict')
const { getPresets } = require('../src/presets')
const { getVariables } = require('../src/variables')
const { getActions } = require('../src/actions')
test('WD rotary presets and labels 1–128', () => {
	const presets = getPresets().filter((p) => p.category === 'Rotaries')
	assert.equal(presets.length, 256)
	const ids = getVariables().map((v) => v.variableId)
	for (let i = 1; i <= 128; i++) {
		const knob = presets.find((p) => p.label === `Rotary ${i}`)
		const label = presets.find((p) => p.label === `Rotary Label ${i}`)
		for (const suffix of ['Name', 'Value']) {
			const id = `Rotary${i}${suffix}`
			assert.ok(ids.includes(id) && label.style.text.includes(`:${id})`))
		}
		const actions = Object.values(knob.steps[0])
			.flat()
			.filter((a) => a.actionId)
		assert.equal(actions.length, 4)
		for (const a of actions) {
			assert.equal(a.options.rotaryId, i)
			assert.equal(getActions({})[a.actionId].options[0].max, 128)
		}
	}
})
// Capture the registered class without starting Companion IPC.
const basePath = require.resolve('@companion-module/base')
const base = require(basePath)
let Instance
try {
	require.cache[basePath].exports = {
		...base,
		runEntrypoint: (cls) => {
			Instance = cls
		},
	}
	require('../src/LiveProfessor')
} finally {
	require.cache[basePath].exports = base
}
function fixture() {
	const values = {}
	const instance = Object.create(Instance.prototype)
	for (const [key, value] of Object.entries({
		values,
		log() {},
		checkFeedbacks() {},
		setVariableDefinitions() {},
		setVariableValues(v) {
			Object.assign(values, v)
		},
	}))
		Object.defineProperty(instance, key, { value, configurable: true })
	instance.init_variables()
	return instance
}
test('initialize all 128 labels before feedback arrives', () => {
	const { values } = fixture()
	for (let i = 1; i <= 128; i++) {
		assert.equal(values[`Rotary${i}Name`], `Rotary${i}`)
		assert.equal(values[`Rotary${i}Value`], '0.0')
	}
})
test('OSC feedback and fine adjustment on every WD rotary', async () => {
	const self = fixture()
	for (const key of ['init_osc', 'init_actions', 'init_presets', 'init_feedbacks', 'updateStatus'])
		Object.defineProperty(self, key, { value: () => {} })
	await self.init({})
	assert.equal(self.liveprofessorState.rotaryValues.length, 128)
	assert.equal(self.liveprofessorState.rotaryPush.length, 128)
	const sent = []
	Object.defineProperty(self, 'parseVariablesInString', { value: String })
	self.sendOscMessage = (path, args) => sent.push([path, args[0].value])
	const actions = getActions(self)
	for (let i = 1; i <= 128; i++) {
		const path = `/Companion/Rotary${i}`
		const button = `/Companion/RotaryButton${i}/Press`
		self.processMessage({ address: path, args: [{ value: 0.5 }] })
		for (const action of ['Press', 'Right', 'Release', 'Left'])
			await actions['GenericRotary' + action].callback({ options: { rotaryId: i } })
		assert.deepEqual(sent.splice(0), [
			[button, 1],
			[path, 0.505],
			[button, 0],
			[path, 0.475],
		])
	}
})
test('separate feedback for the same knob on different pages', () => {
	const self = fixture()
	const osc = require('osc')
	for (const i of [1, 5, 25, 128]) {
		for (const [suffix, text] of [
			['Names', `Parameter ${i}`],
			['Values', `${i} ms`],
		]) {
			const packet = osc.writePacket({ address: `/Companion/Controller${suffix}`, args: [`Rotary${i}`, text] })
			self.processMessage(osc.readPacket(packet, { metadata: true }))
		}
	}
	for (const i of [1, 5, 25, 128]) {
		assert.equal(self.values[`Rotary${i}Name`], `Parameter ${i}`)
		assert.equal(self.values[`Rotary${i}Value`], `${i} ms`)
	}
})
test('connection setting resizes mappings and ignores disabled IDs', async () => {
	const self = fixture(),
		sent = []
	let presets, defs, actions
	for (const [key, value] of Object.entries({
		setPresetDefinitions: (p) => (presets = p),
		setVariableDefinitions: (v) => (defs = v),
		setActionDefinitions: (a) => (actions = a),
		init_feedbacks() {},
		init_osc() {},
		updateStatus() {},
		parseVariablesInString: String,
		sendOscMessage: (path, args) => sent.push(path.includes('RotaryButton') ? [path, args[0].value] : path),
	}))
		Object.defineProperty(self, key, { value })
	const field = self.getConfigFields().find((x) => x.id === 'rotaryCount')
	assert.ok(field)
	assert.deepEqual([field.min, field.max, field.default], [4, 128, 128])
	await self.init({})
	await actions.GenericRotaryPress.callback({ options: { rotaryId: 128 } })
	assert.deepEqual(sent.splice(0), [['/Companion/RotaryButton128/Press', 1]])
	await self.configUpdated({ ...self.config, rotaryCount: 4 })
	assert.deepEqual(sent.splice(0), [['/Companion/RotaryButton128/Press', 0]])
	let previous = 4
	for (const n of [...Array.from({ length: 125 }, (_, i) => i + 4), 4, 128]) {
		await self.configUpdated({ ...self.config, rotaryCount: String(n) })
		assert.deepEqual(sent.splice(0), n > previous ? ['/refresh'] : [])
		previous = n
		assert.equal(presets.filter((p) => p.category === 'Rotaries').length, 2 * n)
		assert.equal(defs.filter((d) => d.variableId.startsWith('Rotary')).length, 2 * n)
		for (const action of Object.values(actions).filter((a) => a.options[0]?.id === 'rotaryId')) {
			assert.equal(action.options[0].max, n)
			await action.callback({ options: { rotaryId: n + 1 } })
		}
		await actions.GenericRotaryRight.callback({ options: { rotaryId: n } })
		assert.deepEqual(sent.splice(0), [`/Companion/Rotary${n}`])
	}
})

test('hidden endpoints do not publish undefined variables', () => {
	const self = fixture()
	self.config = { rotaryCount: 4 }
	self.processMessage({ address: '/Companion/ControllerNames', args: [{ value: 'Rotary5' }, { value: 'Disabled' }] })
	assert.equal(self.values.Rotary5Name, 'Rotary5')
})

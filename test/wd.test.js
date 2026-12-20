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
			assert.equal(getActions({ config: { rotaryCount: 128 } })[a.actionId].options[0].max, 128)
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
	instance.config = { rotaryCount: 128 }
	instance.init_variables()
	return instance
}
test('initialize all 128 labels before feedback arrives', () => {
	const { values } = fixture()
	for (let i = 1; i <= 128; i++) {
		assert.equal(values[`Rotary${i}Name`], `Rotary${i}`)
		assert.equal(values[`Rotary${i}Value`], '—')
	}
})
test('OSC feedback and fine adjustment on every WD rotary', async () => {
	const self = fixture()
	for (const key of ['init_osc', 'init_actions', 'init_presets', 'init_feedbacks', 'updateStatus'])
		Object.defineProperty(self, key, { value: () => {} })
	await self.init({ rotaryCount: 128 })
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
	assert.deepEqual([field.min, field.max, field.default], [4, 128, 4])
	await self.init({ rotaryCount: 128 })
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
		self.processMessage({ address: `/Companion/Rotary${n}`, args: [{ value: 0.5 }] })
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
test('new connections start with four; upgrades keep legacy capacity and explicit counts', () => {
	const upgrade = require('../src/upgrades').at(-1)
	assert.equal(getActions({ config: {} }).GenericRotaryLeft.options[0].max, 4)
	assert.deepEqual(upgrade({}, { config: { host: 'old' } }).updatedConfig, { host: 'old', rotaryCount: 128 })
	for (const config of [null, { rotaryCount: 24 }, { rotaryCount: 4 }])
		assert.equal(upgrade({}, { config }).updatedConfig, null)
})
function receive(self, address, ...args) {
	self.processMessage({ address: '/Companion/' + address, args: args.map((value) => ({ value })) })
}
test('malformed, disabled and button feedback cannot change rotary state or publish blank IDs', () => {
	const self = fixture()
	self.config = { rotaryCount: 4 }
	self.liveprofessorState = { rotaryValues: Array(128).fill(null) }
	const before = { ...self.values }
	for (const id of ['Rotary5', 'Rotary129', 'Rotary0', 'Rotary01', 'RotaryButton1/Press', 'Rotary1junk']) {
		receive(self, id, 0.4)
		receive(self, 'ControllerValues', id, 'bad')
	}
	for (const v of [NaN, Infinity, -1, 1.1, '0.5', undefined]) receive(self, 'Rotary1', v)
	for (const kind of ['ControllerNames', 'ControllerValues'])
		for (const id of ['', '  ', null]) receive(self, kind, id, 'bad')
	assert.deepEqual(self.liveprofessorState.rotaryValues, Array(128).fill(null))
	assert.deepEqual(self.values, before)
	receive(self, 'ControllerNames', 'GenericButton1', 'Mute')
	assert.equal(self.values.GenericButton1Name, 'Mute')
})
test('blank display feedback preserves the previous label and numeric zero', () => {
	const self = fixture()
	receive(self, 'ControllerNames', 'Rotary1', 'Gain')
	receive(self, 'ControllerValues', 'Rotary1', 0)
	for (const blank of ['', ' \t ']) {
		receive(self, 'ControllerNames', 'Rotary1', blank)
		receive(self, 'ControllerValues', 'Rotary1', blank)
		assert.deepEqual([self.values.Rotary1Name, self.values.Rotary1Value], ['Gain', 0])
	}
})
test('same-port host switch accepts only active sender feedback on the replacement socket', async (t) => {
	const { UDPPort } = require('osc')
	t.mock.method(UDPPort.prototype, 'open', () => {})
	t.mock.method(UDPPort.prototype, 'close', () => {})
	const self = fixture()
	for (const key of ['init_actions', 'init_presets', 'init_feedbacks', 'updateStatus'])
		Object.defineProperty(self, key, { value: () => {} })
	const old = { address: '192.0.2.1' }
	const active = { address: '192.0.2.2' }
	await self.init({ host: old.address, feedbackPort: 8011, rotaryCount: 4 })
	const retired = self.oscUdp
	await self.configUpdated({ ...self.config, host: active.address })
	assert.notEqual(self.oscUdp, retired)
	assert.equal(self.oscUdp.options.localPort, retired.options.localPort)
	const feedback = (socket, sender) => {
		for (const [address, ...values] of [
			['/LiveProfessor/Companion/Rotary1', 0.75],
			['/Companion/ControllerNames', 'Rotary1', 'Gain'],
			['/LiveProfessor/Companion/ControllerValues', 'Rotary1', '-3 dB'],
		])
			socket.emit('message', { address, args: values.map((value) => ({ value })) }, undefined, sender)
	}
	const state = () => [self.liveprofessorState.rotaryValues[0], self.values.Rotary1Name, self.values.Rotary1Value]
	feedback(retired, active)
	for (const sender of [old, undefined, {}]) {
		feedback(self.oscUdp, sender)
		assert.deepEqual(state(), [null, 'Rotary1', '—'])
	}
	self.oscUdp.emit('message', { address: '/LiveProfessor/CueLists/NextCue', args: [{ value: 'Intro' }] })
	assert.equal(self.values.NextCueName, 'Intro')
	feedback(self.oscUdp, active)
	assert.deepEqual(state(), [0.75, 'Gain', '-3 dB'])
})

test('wait for fresh position after startup, re-enable and host change; release on original host', async () => {
	const self = fixture(),
		sent = []
	for (const [key, value] of Object.entries({
		init_actions() {},
		init_feedbacks() {},
		init_presets() {},
		init_osc() {},
		updateStatus() {},
		parseVariablesInString: String,
		sendOscMessage: (path, args) => sent.push([self.config.host, path, args?.[0]?.value]),
	}))
		Object.defineProperty(self, key, { value })
	await self.init({ host: 'old', rotaryCount: 5 })
	const act = (dir) => getActions(self)['GenericRotary' + dir].callback({ options: { rotaryId: 5 } })
	const resize = (n) => self.configUpdated({ ...self.config, rotaryCount: n })
	await act('Left')
	assert.deepEqual(sent, [])
	receive(self, 'Rotary5', 0.8)
	await resize(4)
	receive(self, 'Rotary5', 0.9)
	await resize(5)
	sent.length = 0
	receive(self, 'ControllerValues', 'Rotary5', '-3 dB')
	await act('Right')
	assert.deepEqual(sent, [])
	receive(self, 'Rotary5', 0)
	await act('Right')
	assert.deepEqual(sent.pop(), ['old', '/Companion/Rotary5', 0.03])
	await act('Press')
	sent.length = 0
	await self.configUpdated({ ...self.config, host: 'new' })
	await act('Right')
	assert.deepEqual(sent, [['old', '/Companion/RotaryButton5/Press', 0]])
	receive(self, 'Rotary5', 1)
	await act('Left')
	assert.deepEqual(sent.pop(), ['new', '/Companion/Rotary5', 0.97])
})

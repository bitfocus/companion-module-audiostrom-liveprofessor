const { ROTARY_COUNT, rotaryCount } = require('./rotaries')
const { InstanceBase, InstanceStatus, Regex, runEntrypoint } = require('@companion-module/base')

//var presets = require('./presets')
const osc = require('osc')
const { isIPv4 } = require('node:net')
const UpgradeScripts = require('./upgrades')
const { getActions } = require('./actions')
const { getFeedbacks } = require('./feedbacks')
const { getPresets } = require('./presets.js')
const { getVariables } = require('./variables')

var tempoTimer
class LiveProfessorInstance extends InstanceBase {
	constructor(internal) {
		super(internal)
	}

	async init(config, isFirstInit) {
		this.config = config
		this.liveprofessorState = {
			buttons: [],
			tempoflash: false,
			ping: false,
			currentGlobalSnapshot: { id: 0, name: '' },
			rotaryValues: new Array(ROTARY_COUNT).fill(null),
			rotaryPush: new Array(ROTARY_COUNT).fill(false),
			quickAssignMode: false,
		}
		//Set default ports
		if (!this.config.feedbackPort) this.config.feedbackPort = 8011
		if (!this.config.port) this.config.port = 8010

		this.init_actions()
		this.init_feedbacks()
		this.init_variables()
		this.init_osc()
		this.init_presets()
		this.updateStatus(InstanceStatus.Ok)
	}

	// When module gets deleted
	async destroy() {
		if (this.oscUdp) {
			this.oscUdp.close()
			this.oscUdp = null
		}
		this.connecting = false
		clearInterval(tempoTimer)
	}

	//Called when the configuration changes
	async configUpdated(config) {
		const previous = rotaryCount(this.config)
		const count = rotaryCount(config)
		const reconnect = ['host', 'port', 'feedbackPort'].some((k) => String(config[k]) !== String(this.config[k]))
		// Release held buttons on the original host before their actions become unavailable.
		const keep = reconnect ? 0 : Math.min(previous, count)
		for (let i = keep; i < previous; i++) {
			if (this.liveprofessorState.rotaryPush[i]) {
				this.sendOscMessage(`/Companion/RotaryButton${i + 1}/Press`, [{ type: 'f', value: 0 }])
				this.liveprofessorState.rotaryPush[i] = false
			}
		}
		this.liveprofessorState.rotaryValues.fill(null, keep)
		this.config = config
		if (previous !== count) {
			this.init_actions()
			this.init_presets()
			this.setVariableDefinitions(getVariables(count))
		}
		if (count > keep) {
			const added = {}
			for (let i = keep + 1; i <= count; i++) {
				added[`Rotary${i}Name`] = `Rotary${i}`
				added[`Rotary${i}Value`] = '—'
			}
			this.setVariableValues(added)
			if (!reconnect) this.sendOscMessage('/refresh')
		}
		if (!reconnect) return
		await this.destroy()
		this.init_osc()
	}

	// Return config fields for web config
	getConfigFields() {
		return [
			{
				type: 'static-text',
				id: 'info',
				width: 12,
				label: 'Information',
				value: 'You need to also add the Companion Controller to LiveProfessor in the Hardware Controllers window',
			},
			{
				type: 'number',
				id: 'rotaryCount',
				label: 'Rotary endpoints (4–128)',
				width: 6,
				min: 4,
				max: ROTARY_COUNT,
				default: 4,
				step: 1,
			},
			{
				type: 'textinput',
				id: 'host',
				label: 'LiveProfessor IP-Address',
				width: 6,
				default: '127.0.0.1',
				regex: Regex.IP,
			},
			{
				type: 'number',
				id: 'port',
				label: 'LiveProfessor input port (default 8010)',
				default: 8010,
				min: 1,
				max: 65535,
				regex: Regex.PORT,
			},
			{
				type: 'number',
				id: 'feedbackPort',
				label: 'LiveProfessor output port (default 8011)',
				width: 6,
				default: 8011,
				min: 1,
				max: 65535,
				regex: Regex.PORT,
			},
		]
	}

	sendOscMessage = (path, args) => {
		this.oscSend(this.config.host, this.config.port, path, args)
	}

	init_actions() {
		this.setActionDefinitions(getActions(this))
	}

	//Timer used to flash the tempo in the "tap-tempo" button
	tempoTimer() {
		this.liveprofessorState.tempoflash = !this.liveprofessorState.tempoflash
		this.checkFeedbacks('TempoFlash')
	}

	init_feedbacks() {
		this.setFeedbackDefinitions(getFeedbacks(this))
	}

	//Seems to store some states

	init_variables() {
		this.setVariableDefinitions(getVariables(rotaryCount(this.config)))

		const defaults = {
			GenericButton1Name: 'Button 1',
			GenericButton2Name: 'Button 2',
			GenericButton3Name: 'Button 3',
			GenericButton4Name: 'Button 4',
			GenericButton5Name: 'Button 5',
			GenericButton6Name: 'Button 6',
			GenericButton7Name: 'Button 7',
			GenericButton8Name: 'Button 8',
			tempo: '120',
			NextCueName: '',
			ActiveCueName: '',
			ActiveGlobalSnapshot: '',
			TouchNTurnName: '',
		}
		for (let n = 1; n <= rotaryCount(this.config); n++) {
			defaults[`Rotary${n}Name`] = `Rotary${n}`
			defaults[`Rotary${n}Value`] = '—'
		}
		this.setVariableValues(defaults)
		let i
		for (i = 1; i < 100; i++) {
			this.setVariableValues({ [`GSname${i}`]: `Snap ${i}` })
		}
	}

	connect() {
		this.status(this.STATUS_UNKNOWN, 'Connecting')
	}

	init_presets() {
		this.setPresetDefinitions(getPresets(rotaryCount(this.config)))
	}

	init_osc() {
		//Init. OSC to return state from LiveProfessor to companion to update button colors and variables.
		if (this.connecting) {
			this.log('info', 'Already connecting..')
			return
		}

		this.log('info', 'Connecting to LiveProfessor')

		this.oscUdp = new osc.UDPPort({
			localAddress: '0.0.0.0',
			localPort: this.config.feedbackPort,
			address: this.config.host,
			port: this.config.port,
			metadata: true,
		})

		this.connecting = true
		this.log('info', 'opening')

		const port = this.oscUdp
		this.oscUdp.on('error', (err) => {
			if (this.oscUdp !== port) return
			this.log('error', `Error: ${err.message}`)
			this.connecting = false
			this.updateStatus(InstanceStatus.UnknownError, "Can't connect to LiveProfessor")
			if (err.code == 'ECONNREFUSED') {
				this.log('error', 'ECONNREFUSED')
			}
		})

		this.oscUdp.on('close', () => {
			if (this.oscUdp !== port) return
			this.log('debug', 'Connection to LiveProfessor Closed')
			this.connecting = false
			this.updateStatus(InstanceStatus.ConnectionFailure, 'closed')
		})

		this.oscUdp.on('ready', () => {
			if (this.oscUdp !== port) return
			this.connecting = false
			this.log('info', `Connected to LiveProfessor: ${this.config.host}`)
			this.sendOscMessage('/init')
			this.sendOscMessage('/refresh')

			this.updateStatus(InstanceStatus.Ok)
		})

		this.oscUdp.on('message', (message, timeTag, packetInfo) => {
			if (this.oscUdp !== port) return
			// A replacement socket can still receive delayed packets from the previous host.
			if (/^\/(?:LiveProfessor\/)?Companion\/(?:Rotary\d+|ControllerNames|ControllerValues)$/.test(message.address)) {
				if (!isIPv4(this.config.host) || packetInfo?.address !== this.config.host) return
			}
			this.processMessage(message)
		})

		this.oscUdp.on('data', (data) => {})

		this.oscUdp.open()
		this.log('info', 'open')
	}

	//Process OSC Message from LiveProfessor and update variables in Compoanion etc
	processMessage(message) {
		let address = message.address
		let args = message.args
		if (typeof address !== 'string') return
		this.log('info', `OSC input ${address}`)

		if (address.match('CueLists/NextCue')) {
			this.setVariableValues({ NextCueName: args[0].value })
		} else if (address.match('CueLists/ActiveCue')) {
			this.setVariableValues({ ActiveCueName: args[0].value })
		} else if (address.match('GlobalSnapshots/Recalled')) {
			this.liveprofessorState.currentGlobalSnapshot = { id: args[1].value + 1, name: args[0].value }

			this.setVariableValues({
				[`GSname${args[1].value + 1}`]: args[0].value,
				ActiveGlobalSnapshot: args[0].value,
			})
			this.checkFeedbacks('SnapshotRecalled')
		} else if (address.match('GlobalSnapshots/Name')) {
			/* Global Snapshots */
			this.setVariableValues({ [`GSname${args[1].value + 1}`]: args[0].value })
		} else if (address.match('GlobalSnapshots/Added')) {
			this.setVariableValues({
				[`GSname${args[1].value + 1}`]: args[0].value,
				ActiveGlobalSnapshot: args[0].value,
			})
			this.liveprofessorState.currentGlobalSnapshot = { id: args[1].value, name: args[0].value }
			this.checkFeedbacks('SnapshotRecalled')
		} else if (address.match('GlobalSnapshots/Removed')) {
			this.setVariableValues({ [`GSname${args[1].value + 1}`]: `Snap ${args[1].value + 1}` })
			this.sendOscMessage('/GlobalSnapshots/Refresh', [])
		} else if (address.match('/LiveProfessor/GlobalSnapshots/Moved')) {
			this.sendOscMessage('/GlobalSnapshots/Refresh', [])
		} else if (address.match('/ViewSets/Recall')) {
			/* View Sets */
			this.liveprofessorState.currentViewSetId = args[0].value + 1
			this.checkFeedbacks('ViewSetRecalled')
		} else if (address.match('/ViewSets/Changed')) {
			this.sendOscMessage('/LiveProfessor/ViewSets/Refresh', [])
		} else if (address.match('/ViewSets/Update')) {
			this.setVariableValues({ [`ViewSetName${args[1].value + 1}`]: args[0].value })
		}
		if (address.match('/LiveProfessor/Ping')) {
			//Get button nr:
			this.liveprofessorState.ping = !this.liveprofessorState.ping
			this.checkFeedbacks('ping')
		}
		if (address.match('/LiveProfessor/TempoChange')) {
			let tempo = args[0].value
			this.setVariableValues({ tempo: Math.round(tempo) })
			clearInterval(tempoTimer)
			const _this = this
			tempoTimer = setInterval(
				function () {
					_this.tempoTimer()
				},
				60000 / tempo / 2,
			)
		}
		/* Generic Buttons */
		if (address.match('/Companion/GenericButtons')) {
			//Get button nr:
			let nr = parseInt(address.substring(32))
			this.liveprofessorState.buttons[nr] = args[0].value
			this.checkFeedbacks('GenericButton')
		} else if (address.includes('/Companion/Rotary')) {
			const match = /^\/(?:LiveProfessor\/)?Companion\/Rotary([1-9]\d*)$/.exec(address)
			const value = args?.[0]?.value
			if (!match || Number(match[1]) > rotaryCount(this.config) || !Number.isFinite(value) || value < 0 || value > 1)
				return
			this.liveprofessorState.rotaryValues[Number(match[1]) - 1] = value
			this.checkFeedbacks('Rotary')
		} else if (address.match('/Command/General/TouchAndTurnChange')) {
			//Get button nr:
			let parameterName = args[0].value
			this.setVariableValues({ TouchNTurnName: parameterName })
		} else if (/^\/(?:LiveProfessor\/)?Companion\/Controller(Names|Values)$/.test(address)) {
			const id = args?.[0]?.value
			const value = args?.[1]?.value
			if (typeof id !== 'string' || !id.trim() || value == null || (typeof value === 'string' && !value.trim())) return
			if (id.startsWith('Rotary') && (!/^Rotary[1-9]\d*$/.test(id) || Number(id.slice(6)) > rotaryCount(this.config)))
				return
			const suffix = address.endsWith('Names') ? 'Name' : 'Value'
			this.setVariableValues({ [id + suffix]: value })
		} else if (address.match('/Controller/QuickAssign')) {
			this.liveprofessorState.quickAssignMode = args[0].value
			this.checkFeedbacks('QuickAssignMode')
		}
	}
}

runEntrypoint(LiveProfessorInstance, UpgradeScripts)

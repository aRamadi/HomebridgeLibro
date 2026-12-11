// Unofficial plugin, not affiliated with PetLibro
// Use at your own risk
// Check PetLibro's ToS before use

const axios = require('axios');
const crypto = require('crypto');

const PETLIBRO_APP_VERSION = '1.8.20';
const PETLIBRO_CLIENT_HEADERS = Object.freeze({
  'User-Agent': `PetLibro/${PETLIBRO_APP_VERSION}`,
  'source': 'ANDROID',
  'language': 'EN',
  'version': PETLIBRO_APP_VERSION
});

let Service, Characteristic;

module.exports = function(homebridge) {
  Service = homebridge.hap.Service;
  Characteristic = homebridge.hap.Characteristic;
  
  homebridge.registerPlatform("homebridge-petlibro", "PetLibroPlatform", PetLibroPlatform);
};

class PetLibroPlatform {
  constructor(log, config, api) {
    this.log = log;
    this.config = config;
    this.api = api;
    this.accessories = [];
    this.feederInstances = new Map(); // Track active feeder instances
    
    // Shared authentication state across all devices
    this.accessToken = null;
    this.refreshToken = null;
    this.tokenExpiry = null;
    
    // PetLibro API configuration
    this.email = this.config.email;
    this.password = this.config.password;
    this.baseUrl = this.config.apiEndpoint || 'https://api.us.petlibro.com';
    
    this.api.on('didFinishLaunching', () => {
      this.discoverDevices();
    });
  }
  
  configureAccessory(accessory) {
    this.log.info('Loading accessory from cache:', accessory.displayName);
    this.accessories.push(accessory);
  }
  
  // Hash password like the HomeAssistant plugin does
  hashPassword(password) {
    return crypto.createHash('md5').update(password).digest('hex');
  }
  
  async authenticate() {
    if (!this.email || !this.password) {
      throw new Error('Email and password are required in config');
    }

    try {
      this.log('Authenticating with PetLibro API...');
      
      const payload = {
        appId: 1,
        appSn: 'c35772530d1041699c87fe62348507a8',
        country: this.config.country || 'US',
        email: this.email,
        password: this.hashPassword(this.password),
        phoneBrand: '',
        phoneSystemVersion: '',
        timezone: this.config.timezone || 'America/New_York',
        thirdId: null,
        type: null
      };
      
      const response = await axios.post(`${this.baseUrl}/member/auth/login`, payload, {
        headers: {
          ...PETLIBRO_CLIENT_HEADERS,
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Accept-Language': 'en-US',
          'timezone': payload.timezone
        },
        timeout: 10000
      });
      
      const data = response.data;
      if (data && data.code === 0) {
        if (data.data && data.data.token) {
          this.accessToken = data.data.token;
          this.refreshToken = data.data.refresh_token || null;
          
          const expiresIn = data.data.expires_in || 3600;
          this.tokenExpiry = Date.now() + (expiresIn * 1000);
          
          this.log('Authentication successful!');
          return;
        } else {
          throw new Error('Authentication succeeded but no token found in data.token');
        }
      } else if (data && data.code) {
        const errorMsg = data.msg || data.message || 'Unknown error';
        throw new Error(`Authentication failed: ${errorMsg} (code: ${data.code})`);
      } else {
        throw new Error('Unexpected response format');
      }
      
    } catch (error) {
      this.log.error('Authentication failed:', error.message);
      if (error.response) {
        this.log.error('   Status:', error.response.status);
        this.log.error('   Data:', JSON.stringify(error.response.data, null, 2));
      }
      throw error;
    }
  }
  
  async refreshAuthToken() {
    if (!this.refreshToken) {
      return this.authenticate();
    }
    
    try {
      const response = await axios.post(`${this.baseUrl}/member/auth/refresh`, {
        refresh_token: this.refreshToken
      }, {
        headers: {
          ...PETLIBRO_CLIENT_HEADERS,
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.accessToken}`
        }
      });
      
      if (response.data && response.data.access_token) {
        this.accessToken = response.data.access_token;
        this.tokenExpiry = Date.now() + (response.data.expires_in * 1000);
        this.log('Token refreshed successfully');
      }
    } catch (error) {
      this.log.warn('Token refresh failed, re-authenticating...');
      return this.authenticate();
    }
  }
  
  async ensureAuthenticated() {
    if (this.reauthPromise) {
      return this.reauthPromise;
    }
    if (!this.accessToken || Date.now() >= this.tokenExpiry) {
      // Share one refresh/login between concurrent callers: a second login would
      // sign out the first.
      this.reauthPromise = this.refreshAuthToken().finally(() => { this.reauthPromise = null; });
      return this.reauthPromise;
    }
  }
  
  async fetchDevicesFromAPI() {
    try {
      this.log('Fetching device list from PetLibro API...');
      await this.ensureAuthenticated();
      
      const response = await axios.post(`${this.baseUrl}/device/device/list`, {}, {
        headers: {
          ...PETLIBRO_CLIENT_HEADERS,
          'Content-Type': 'application/json',
          'token': this.accessToken,
          'timezone': this.config.timezone || 'America/New_York'
        },
        timeout: 10000
      });
      
      if (response.data && response.data.code === 0 && response.data.data) {
        const devices = response.data.data;
        
        if (Array.isArray(devices) && devices.length > 0) {
          this.log(`Found ${devices.length} device(s) in PetLibro account`);
          return devices;
        } else {
          this.log.warn('No devices found in PetLibro account');
          return [];
        }
      } else if (response.data && response.data.code !== 0) {
        const errorMsg = response.data.msg || 'Unknown error';
        throw new Error(`Device list API error: ${errorMsg} (code: ${response.data.code})`);
      } else {
        throw new Error('Unexpected response format from device list endpoint');
      }
      
    } catch (error) {
      this.log.error('Failed to get devices:', error.message);
      if (error.response) {
        this.log.error('   Status:', error.response.status);
        this.log.error('   Data:', JSON.stringify(error.response.data, null, 2));
      }
      throw error;
    }
  }
  
  /**
   * POST to the PetLibro API and return `data`. If PetLibro has signed us out
   * (for example because the same account logged in elsewhere), log in again
   * and retry once.
   */
  async apiPost(path, body, opts = {}, retried = false) {
    await this.ensureAuthenticated();
    let response;
    try {
      response = await axios.post(`${this.baseUrl}${path}`, body || {}, {
        headers: {
          ...PETLIBRO_CLIENT_HEADERS,
          'Content-Type': 'application/json',
          'token': this.accessToken,
          'timezone': this.config.timezone || 'America/New_York'
        },
        timeout: opts.timeout || 10000
      });
    } catch (error) {
      if (error.response && error.response.status === 401 && !retried) {
        await this.reauthenticate();
        return this.apiPost(path, body, opts, true);
      }
      throw error;
    }

    const data = response.data;
    if (data && data.code === 0) {
      return data.data;
    }
    if (opts.allowEmpty && (typeof data === 'number' || data === 0 || data === '' || data == null)) {
      return data;
    }
    const msg = (data && (data.msg || data.message)) || 'Unknown error';
    if (!retried && data && (data.code === 1009 || /login|token|auth/i.test(msg))) {
      this.log.warn(`PetLibro session expired (${msg}); logging in again`);
      await this.reauthenticate();
      return this.apiPost(path, body, opts, true);
    }
    throw new Error(`${path}: ${msg} (code: ${data && data.code})`);
  }

  /** Log in again, sharing one attempt between concurrent callers. */
  reauthenticate() {
    if (!this.reauthPromise) {
      this.accessToken = null;
      this.reauthPromise = this.authenticate().finally(() => { this.reauthPromise = null; });
    }
    return this.reauthPromise;
  }

  async discoverDevices() {
    try {
      // Authenticate first
      await this.authenticate();
      
      // Fetch all devices from the API
      const devices = await this.fetchDevicesFromAPI();
      
      if (devices.length === 0) {
        this.log.warn('No devices found to configure');
        return;
      }
      
      // Track which UUIDs we found in the API
      const foundUUIDs = new Set();
      const newAccessories = [];
      
      // Create/update accessories for each device
      for (const device of devices) {
        const deviceSn = device.deviceSn || device.device_id || device.deviceId || device.id || device.serial;
        const deviceName = device.deviceName || device.device_name || device.name || 'Pet Feeder';
        const deviceModel = device.productName || device.product_name || device.model || 'Smart Feeder';
        
        if (!deviceSn) {
          this.log.warn('Device found without serial number, skipping:', JSON.stringify(device));
          continue;
        }
        
        const uuid = this.api.hap.uuid.generate('petlibro-feeder-' + deviceSn);
        foundUUIDs.add(uuid);
        
        const existingAccessory = this.accessories.find(accessory => accessory.UUID === uuid);
        
        if (existingAccessory) {
          this.log.info('Restoring existing accessory from cache:', existingAccessory.displayName);
          // Update the context with latest device info
          existingAccessory.context.device = device;
          new PetLibroFeeder(this, existingAccessory, device);
          this.feederInstances.set(uuid, existingAccessory);
        } else {
          this.log.info('Adding new accessory:', deviceName, `(${deviceSn})`);
          const accessory = new this.api.platformAccessory(deviceName, uuid);
          accessory.context.device = device;
          new PetLibroFeeder(this, accessory, device);
          newAccessories.push(accessory);
          this.feederInstances.set(uuid, accessory);
        }
      }
      
      // Register all new accessories at once
      if (newAccessories.length > 0) {
        this.api.registerPlatformAccessories("homebridge-petlibro", "PetLibroPlatform", newAccessories);
        this.log.info(`Registered ${newAccessories.length} new accessory(s)`);
      }
      
      // Remove accessories that are no longer in the API
      const accessoriesToRemove = this.accessories.filter(accessory => !foundUUIDs.has(accessory.UUID));
      if (accessoriesToRemove.length > 0) {
        this.log.info(`Removing ${accessoriesToRemove.length} accessory(s) no longer in account`);
        this.api.unregisterPlatformAccessories("homebridge-petlibro", "PetLibroPlatform", accessoriesToRemove);
      }
      
    } catch (error) {
      this.log.error('Failed to discover devices:', error.message);
      // Don't throw - let Homebridge continue with other plugins
    }
  }
}

// HomeKit accessory for one PetLibro feeder. Besides the original "feed" switch it
// shows food level, dispenser problems, battery, desiccant life and switches for
// the feeding schedule, indicator light and sounds, kept fresh by polling.
class PetLibroFeeder {
  constructor(platform, accessory, device) {
    this.platform = platform;
    this.accessory = accessory;
    this.log = platform.log;
    this.config = platform.config;
    this.device = device;
    this.hap = platform.api.hap;

    this.deviceId = device.deviceSn || device.device_id || device.deviceId || device.id || device.serial;
    this.name = device.deviceName || device.device_name || device.name || 'Pet Feeder';
    this.model = device.productName || device.product_name || device.model || 'Smart Feeder';

    // Latest state from PetLibro
    this.real = {};
    this.base = {};
    this.hasState = false;

    const { Service, Characteristic } = this.hap;
    const feature = (key) => this.config[key] !== false;

    this.accessory.getService(Service.AccessoryInformation)
      .setCharacteristic(Characteristic.Manufacturer, 'PetLibro')
      .setCharacteristic(Characteristic.Model, this.model)
      .setCharacteristic(Characteristic.SerialNumber, this.deviceId || 'Unknown')
      .setCharacteristic(Characteristic.FirmwareRevision, device.firmwareVersion || device.firmware_version || '1.0.0');

    // Feed switch (the original service, no subtype)
    this.switchService = this.accessory.services.find((s) => s.UUID === Service.Switch.UUID && !s.subtype)
      || this.accessory.addService(Service.Switch, this.name);
    this.switchService.setCharacteristic(Characteristic.Name, this.name);
    this.switchService.setPrimaryService(true);
    this.switchService.getCharacteristic(Characteristic.On)
      .onGet(this.getOn.bind(this))
      .onSet(this.setOn.bind(this));

    // Food Low sensor: "Detected" when the hopper is running low
    this.foodService = this.optionalService(feature('foodLowSensor'), Service.OccupancySensor, 'foodlow', 'Food Low');
    if (this.foodService) {
      this.foodService.getCharacteristic(Characteristic.OccupancyDetected)
        .onGet(() => this.stateOrFail(() => this.foodLowValue()));
    }

    // Feeder Problem sensor: dispenser blocked, door error or device fault
    this.problemService = this.optionalService(feature('problemSensor'), Service.OccupancySensor, 'problem', 'Feeder Problem');
    if (this.problemService) {
      this.problemService.getCharacteristic(Characteristic.OccupancyDetected)
        .onGet(() => this.stateOrFail(() => (this.problems().length ? 1 : 0)));
    }

    // Backup battery
    this.batteryService = this.optionalService(feature('battery'), Service.Battery, 'battery', 'Battery');

    // Desiccant life, shown like a filter (reset from Home resets it on the feeder)
    this.desiccantService = this.optionalService(feature('desiccant'), Service.FilterMaintenance, 'desiccant', 'Desiccant');
    if (this.desiccantService) {
      if (!this.desiccantService.testCharacteristic(Characteristic.FilterLifeLevel)) {
        this.desiccantService.addOptionalCharacteristic(Characteristic.FilterLifeLevel);
      }
      this.desiccantService.getCharacteristic(Characteristic.ResetFilterIndication)
        .onSet(async () => {
          await this.command('Desiccant reset', '/device/device/desiccantReset',
            { deviceSn: this.deviceId, requestId: this.generateRequestId(), timeout: 5000 });
          this.real.remainingDesiccantDays = this.real.changeDesiccantFrequency;
          this.refresh();
          setTimeout(() => this.poll(), 5000);
        });
    }

    // Switches for settings
    this.scheduleService = this.settingSwitch(feature('scheduleSwitch'), 'schedule', 'Feeding Schedule',
      () => !!this.base.enableFeedingPlan,
      (on) => this.command(`Feeding schedule ${on ? 'on' : 'off'}`, '/device/setting/updateFeedingPlanSwitch',
        { deviceSn: this.deviceId, enable: on }).then(() => { this.base.enableFeedingPlan = on; }));
    this.lightService = this.settingSwitch(feature('lightSwitch'), 'light', 'Indicator Light',
      () => !!this.real.lightSwitch,
      (on) => this.command(`Indicator light ${on ? 'on' : 'off'}`, '/device/setting/updateLightingSetting',
        { deviceSn: this.deviceId, lightSwitch: on, lightAgingType: 1, lightingStartTime: null, lightingEndTime: null })
        .then(() => { this.real.lightSwitch = on; }));
    this.soundService = this.settingSwitch(feature('soundSwitch'), 'sound', 'Sounds',
      () => !!this.real.soundSwitch,
      (on) => this.command(`Sounds ${on ? 'on' : 'off'}`, '/device/setting/updateSoundSetting',
        { deviceSn: this.deviceId, soundSwitch: on, soundAgingType: 1, soundStartTime: null, soundEndTime: null })
        .then(() => { this.real.soundSwitch = on; }));

    this.log.info(`Initialized feeder: ${this.name} (${this.deviceId})`);

    // Poll PetLibro for state
    const seconds = Math.max(30, parseInt(this.config.pollInterval, 10) || 60);
    this.poll();
    this.pollTimer = setInterval(() => this.poll(), seconds * 1000);
    platform.api.on('shutdown', () => clearInterval(this.pollTimer));
  }

  /** Add (or keep) a service when enabled, remove it when disabled. */
  optionalService(enabled, type, subtype, label) {
    const { Characteristic } = this.hap;
    const existing = this.accessory.getServiceById(type, subtype);
    if (!enabled) {
      if (existing) {
        this.accessory.removeService(existing);
      }
      return null;
    }
    const service = existing || this.accessory.addService(type, label, subtype);
    service.setCharacteristic(Characteristic.Name, label);
    if (!service.testCharacteristic(Characteristic.ConfiguredName)) {
      service.addOptionalCharacteristic(Characteristic.ConfiguredName);
    }
    if (!existing) {
      service.setCharacteristic(Characteristic.ConfiguredName, label);
    }
    if (!this.switchService.linkedServices.includes(service)) {
      this.switchService.addLinkedService(service);
    }
    return service;
  }

  settingSwitch(enabled, subtype, label, get, set) {
    const { Service, Characteristic } = this.hap;
    const service = this.optionalService(enabled, Service.Switch, subtype, label);
    if (service) {
      service.getCharacteristic(Characteristic.On)
        .onGet(() => this.stateOrFail(get))
        .onSet(async (value) => {
          try {
            await set(!!value);
          } finally {
            setTimeout(() => this.refresh(), 100);
          }
        });
    }
    return service;
  }

  /** Return a value from the last poll, or "Not Responding" if we have none or the feeder is offline. */
  stateOrFail(fn) {
    if (!this.hasState || this.real.online === false) {
      throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
    return fn();
  }

  foodLowValue() {
    const low = this.real.surplusGrain === false || this.real.warehouseSurplusGrain === 'LACK'
      || this.real.warehouseSurplusGrain === 'EMPTY';
    return low ? 1 : 0;
  }

  problems() {
    const r = this.real;
    const list = [];
    if (r.grainOutletState === false) {
      list.push('dispenser blocked');
    }
    if (r.barnDoorError === true || (r.doorErrorState && r.doorErrorState !== 'NORMAL')) {
      list.push(`door error (${r.doorErrorState || 'barn door'})`);
    }
    if (r.errorState === true) {
      list.push('device error');
    }
    if (r.deviceStoppedWorking === true) {
      list.push('stopped working');
    }
    return list;
  }

  async poll() {
    try {
      const [real, base] = await Promise.all([
        this.platform.apiPost('/device/device/realInfo', { id: this.deviceId, deviceSn: this.deviceId }),
        this.platform.apiPost('/device/device/baseInfo', { id: this.deviceId, deviceSn: this.deviceId }),
      ]);
      const before = this.summary();
      this.real = real || {};
      this.base = base || {};
      const wasMissing = !this.hasState;
      this.hasState = true;
      const after = this.summary();
      if (wasMissing || before !== after) {
        this.log.info(`[${this.name}] ${after}`);
      }
      this.refresh();
    } catch (error) {
      this.log.warn(`[${this.name}] Could not read feeder state: ${error.message}`);
    }
  }

  summary() {
    if (!this.hasState) {
      return '';
    }
    const r = this.real;
    const problems = this.problems();
    return [
      r.online === false ? 'OFFLINE' : 'online',
      `food ${this.foodLowValue() ? 'LOW' : 'ok'}`,
      problems.length ? `PROBLEM: ${problems.join(', ')}` : 'no problems',
      `battery ${r.electricQuantity ?? '?'}%`,
      `desiccant ${r.remainingDesiccantDays ?? '?'}/${r.changeDesiccantFrequency ?? '?'} days`,
      `schedule ${this.base.enableFeedingPlan ? 'on' : 'off'}`,
      `light ${r.lightSwitch ? 'on' : 'off'}`,
      `sounds ${r.soundSwitch ? 'on' : 'off'}`,
    ].join(', ');
  }

  /** Push the latest state to HomeKit. */
  refresh() {
    if (!this.hasState) {
      return;
    }
    const { Characteristic: C } = this.hap;
    const r = this.real;
    const offline = r.online === false;
    const fault = offline ? C.StatusFault.GENERAL_FAULT : C.StatusFault.NO_FAULT;

    if (this.foodService) {
      this.foodService.updateCharacteristic(C.OccupancyDetected, this.foodLowValue());
      this.foodService.updateCharacteristic(C.StatusFault, fault);
    }
    if (this.problemService) {
      this.problemService.updateCharacteristic(C.OccupancyDetected, this.problems().length ? 1 : 0);
      this.problemService.updateCharacteristic(C.StatusFault, fault);
    }
    if (this.batteryService && typeof r.electricQuantity === 'number') {
      const level = Math.max(0, Math.min(100, r.electricQuantity));
      this.batteryService.updateCharacteristic(C.BatteryLevel, level);
      this.batteryService.updateCharacteristic(C.StatusLowBattery,
        (r.batteryState === 'low' || level <= 20) ? C.StatusLowBattery.BATTERY_LEVEL_LOW : C.StatusLowBattery.BATTERY_LEVEL_NORMAL);
      // The backup is ordinary (non-rechargeable) batteries
      this.batteryService.updateCharacteristic(C.ChargingState, C.ChargingState.NOT_CHARGEABLE);
    }
    if (this.desiccantService && typeof r.remainingDesiccantDays === 'number') {
      const total = r.changeDesiccantFrequency > 0 ? r.changeDesiccantFrequency : 30;
      const life = Math.max(0, Math.min(100, Math.round((r.remainingDesiccantDays / total) * 100)));
      this.desiccantService.updateCharacteristic(C.FilterLifeLevel, life);
      this.desiccantService.updateCharacteristic(C.FilterChangeIndication,
        r.remainingDesiccantDays <= 1 ? C.FilterChangeIndication.CHANGE_FILTER : C.FilterChangeIndication.FILTER_OK);
    }
    if (this.scheduleService) {
      this.scheduleService.updateCharacteristic(C.On, !!this.base.enableFeedingPlan);
    }
    if (this.lightService) {
      this.lightService.updateCharacteristic(C.On, !!r.lightSwitch);
    }
    if (this.soundService) {
      this.soundService.updateCharacteristic(C.On, !!r.soundSwitch);
    }
  }

  /** Send a setting command; on failure tell HomeKit so the switch flips back. */
  async command(label, path, body) {
    try {
      await this.platform.apiPost(path, body);
      this.log.info(`[${this.name}] ${label}`);
    } catch (error) {
      this.log.error(`[${this.name}] ${label} failed: ${error.message}`);
      throw new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
  }

  async getOn() {
    // Momentary switch for feeding
    return false;
  }

  async setOn(value) {
    if (value) {
      this.log(`[${this.name}] Feed button tapped! Triggering manual feeding...`);

      try {
        await this.triggerFeeding();
        this.log(`[${this.name}] Feeding command completed successfully`);

        setTimeout(() => {
          this.switchService.getCharacteristic(this.hap.Characteristic.On).updateValue(false);
        }, 1000);
        // Pick up the new food level / any jam shortly after dispensing
        setTimeout(() => this.poll(), 15000);
      } catch (error) {
        this.log.error(`[${this.name}] Failed to trigger feeding:`, error.message);

        setTimeout(() => {
          this.switchService.getCharacteristic(this.hap.Characteristic.On).updateValue(false);
        }, 100);
      }
    }
  }

  async triggerFeeding() {
    if (!this.deviceId) {
      throw new Error('Device ID not found - cannot send feed command');
    }

    const portions = parseInt(this.config.portions || 1);
    this.log(`[${this.name}] Sending manual feed command (${portions} portion(s))`);

    await this.platform.apiPost('/device/device/manualFeeding', {
      deviceSn: this.deviceId,
      grainNum: portions,
      requestId: this.generateRequestId(),
    }, { timeout: 15000, allowEmpty: true });
    this.log(`[${this.name}] Manual feeding triggered successfully!`);
  }

  generateRequestId() {
    return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
  }
}

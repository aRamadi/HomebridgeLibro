# Homebridge PetLibro Smart Feeder

A Homebridge plugin that integrates PetLibro smart feeders with Apple HomeKit, allowing you to trigger manual feeding sessions directly from your iOS Home app.

## About this fork

This is a fork of [HomebridgeLibro](https://github.com/praveensharma/HomebridgeLibro) by Praveen Sharma, who wrote the original plugin: sign-in, feeder discovery and manual feeding. This fork adds:

- Food Low and Feeder Problem sensors
- Backup battery level and low-battery warning
- Desiccant life, with reset from the Home app
- Feeding Schedule, Indicator Light and Sounds switches
- Regular status updates, and automatic re-login if PetLibro signs the plugin out
- A setting to turn each of the added features off

**This version is not on npm.** The `homebridge-petlibro` package on npm, and in the Homebridge plugin search, is the original plugin without these additions. To get this version, install it from GitHub as shown below.

## Features

- 🍽️ **Manual Feeding**: Trigger feeding sessions from your Home app
- 📱 **HomeKit Integration**: Works seamlessly with Apple's Home ecosystem
- 🔄 **Momentary Switch**: Switch automatically resets after feeding
- 🛡️ **Robust Error Handling**: Graceful failures that won't break Homebridge
- 🔐 **Secure Authentication**: Uses the same API as the official PetLibro app
- 🐾 **Multi-Device Support**: Automatically discovers and adds all feeders linked to your account
- 🥣 **Food Low sensor**: Get a Home notification when the hopper runs low
- ⚠️ **Feeder Problem sensor**: Alerts when the dispenser is blocked or the feeder reports an error
- 🔋 **Battery**: Backup battery level and low-battery warning
- 💧 **Desiccant life**: Days left shown as filter life, with reset from the Home app
- 📅 **Feeding Schedule, Indicator Light and Sounds switches**
- 🔁 **Automatic re-login** if PetLibro signs the plugin out

## Supported Devices

This plugin works with PetLibro feeders that use the main PetLibro app (not PetLibro Lite):

- Granary Smart Feeder (PLAF103)
- Space Smart Feeder (PLAF107) 
- Air Smart Feeder (PLAF108)
- Polar Wet Food Feeder (PLAF109)
- Granary Smart Camera Feeder (PLAF203)
- One RFID Smart Feeder (PLAF301)

## Installation

Open the terminal in the Homebridge UI and run this from your Homebridge storage folder (usually `/var/lib/homebridge`):

```bash
cd /var/lib/homebridge
npm install git+https://github.com/aRamadi/HomebridgeLibro.git
```

Then restart Homebridge. It uses the same plugin and platform names as the original, so it replaces the original if you already have it, and your existing settings keep working.

## Configuration

### Using Homebridge Config UI X

After installation, configure the plugin through the Homebridge web interface. You'll need:

- Your PetLibro account email
- Your PetLibro account password
- Number of portions to dispense (optional, defaults to 1)

### Manual Configuration

Add the following to your Homebridge `config.json` in the `platforms` section:

```json
{
  "platforms": [
    {
      "platform": "PetLibroPlatform",
      "email": "your-petlibro-email@example.com",
      "password": "your-petlibro-password",
      "portions": 1,
      "timezone": "America/New_York",
      "country": "US"
    }
  ]
}
```

### Configuration Options

| Option | Required | Default | Description |
|--------|----------|---------|-------------|
| `platform` | Yes | | Must be `"PetLibroPlatform"` |
| `email` | Yes | | Your PetLibro account email |
| `password` | Yes | | Your PetLibro account password |
| `portions` | No | `1` | Number of portions per feeding (1-10) |
| `timezone` | No | `"America/New_York"` | Your timezone |
| `country` | No | `"US"` | Your country code |
| `pollInterval` | No | `60` | Seconds between status updates (30-3600) |
| `foodLowSensor` | No | `true` | Food Low sensor |
| `problemSensor` | No | `true` | Feeder Problem sensor |
| `battery` | No | `true` | Battery level |
| `desiccant` | No | `true` | Desiccant life (as filter) |
| `scheduleSwitch` | No | `true` | Feeding Schedule switch |
| `lightSwitch` | No | `true` | Indicator Light switch |
| `soundSwitch` | No | `true` | Sounds switch |

## Multi-Device Support

The plugin automatically discovers all PetLibro devices linked to your account:

- Each feeder appears as a separate switch in HomeKit
- Devices use their names from the PetLibro app
- New devices are added automatically on Homebridge restart
- Removed devices are automatically cleaned up

## Important Setup Notes

### Account Limitations

⚠️ **PetLibro only allows one device to be logged into an account at a time.**

**Recommended Setup:**
1. Create a second PetLibro account with a different email
2. In your main PetLibro app, share your feeder to the new account
3. Use the new account credentials in this Homebridge plugin

This allows both your mobile app and Homebridge to work simultaneously.

### Verification Steps

Before configuring the plugin:
1. ✅ Verify your credentials work in the official PetLibro mobile app
2. ✅ Ensure you're using the main "PetLibro" app (not "PetLibro Lite")
3. ✅ Confirm your feeder is connected to WiFi and working normally

## Usage

1. After configuration, your feeder will appear as a switch in the Home app
2. Tap the switch to trigger a manual feeding
3. The switch automatically turns off after 1 second (momentary behavior)
4. Check Homebridge logs to confirm feeding was successful

All other controls appear inside the same feeder tile:

| In Apple Home | What it does |
|---|---|
| **Food Low** (sensor) | "Detected" when food is low; turn on notifications for it in the Home app |
| **Feeder Problem** (sensor) | "Detected" if the dispenser is blocked, the door has an error, or the feeder reports a fault |
| **Battery** | Backup battery level; low-battery warning at 20% |
| **Desiccant** | Desiccant life as a percentage; "Reset" in the Home app resets it on the feeder |
| **Feeding Schedule** | Turn the feeding schedule on or off (e.g. while away or at the vet) |
| **Indicator Light** / **Sounds** | Turn the feeder's light or sounds on or off |

State is read from PetLibro every 60 seconds by default. The log shows a one-line summary whenever something changes.
These extra features have been tested on the Granary Smart Camera Feeder (PLAF203); other models may report fewer of them. You can turn each one off in the plugin settings.

## Troubleshooting

### Authentication Issues

**Problem**: Plugin fails to authenticate
- ✅ Verify email/password work in the PetLibro mobile app
- ✅ Ensure only one device is logged into your PetLibro account
- ✅ Try creating a dedicated account for Homebridge (recommended)

### Device Not Found

**Problem**: Plugin authenticates but can't find your feeder
- ✅ Confirm your feeder appears in the PetLibro mobile app
- ✅ Check that device sharing is set up correctly (if using separate account)
- ✅ Look at Homebridge logs for device discovery details

### Feeding Not Working

**Problem**: Switch appears but feeding doesn't work
- ✅ Ensure feeder has food and is powered on
- ✅ Verify feeder connectivity in the PetLibro app
- ✅ Check Homebridge logs for API error messages
- ✅ Try manual feeding through the official app first

### Common Error Messages

**"Invalid account or password"**
- Check credentials are correct
- Ensure no other device is logged into the account

**"Device ID not found"**
- Verify device sharing is configured properly
- Check that the feeder appears in your account

**"Authentication failed: SYSTEM_ERROR"**
- Usually indicates incorrect API credentials
- Verify you're using the main PetLibro app (not Lite)

## Technical Details

This plugin uses the same API endpoints as the official PetLibro mobile application, reverse-engineered from the open-source [HomeAssistant PetLibro integration](https://github.com/jjjonesjr33/petlibro).

### API Endpoints Used
- Authentication: `POST /member/auth/login`
- Device Discovery: `POST /device/device/list`  
- Manual Feeding: `POST /device/device/manualFeeding`

## Contributing

Found a bug or want to contribute? 

1. If the problem also happens in the original plugin, check its [issues](https://github.com/praveensharma/HomebridgeLibro/issues). Please don't report problems with the features added by this fork there.
2. Create a detailed bug report with:
   - Homebridge logs
   - Device model
   - Configuration (without credentials)
3. Test that your feeder works with the official PetLibro app

## Legal Disclaimer

⚠️ **This is an unofficial plugin, not affiliated with PetLibro.**

- Use at your own risk
- API endpoints may change without notice
- Check PetLibro's Terms of Service before use
- The plugin is reverse-engineered from publicly available information

## License

MIT License - see [LICENSE](LICENSE) file for details.

## Acknowledgments

- Original plugin, [HomebridgeLibro](https://github.com/praveensharma/HomebridgeLibro), by Praveen Sharma
- Based on the [HomeAssistant PetLibro integration](https://github.com/jjjonesjr33/petlibro) by jjjonesjr33
- Built for the [Homebridge](https://homebridge.io/) platform

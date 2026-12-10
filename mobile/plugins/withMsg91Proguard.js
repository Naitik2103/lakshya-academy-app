const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

const PROGUARD_MARKER = '# MSG91 SendOTP R8 keep rules';
const MSG91_PROGUARD_RULES = `
${PROGUARD_MARKER}
-keep class com.biometrics.RawFetch { *; }
-keep class com.biometrics.BiometricAuth { *; }
-keep class com.biometrics.BiometricAuthPackage { *; }
-dontwarn com.biometrics.**
`;

module.exports = function withMsg91Proguard(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const proguardPath = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'proguard-rules.pro'
      );
      if (fs.existsSync(proguardPath)) {
        const current = fs.readFileSync(proguardPath, 'utf8');
        if (!current.includes(PROGUARD_MARKER)) {
          fs.writeFileSync(proguardPath, `${current.trimEnd()}\n${MSG91_PROGUARD_RULES}`);
        }
      }
      return modConfig;
    },
  ]);
};

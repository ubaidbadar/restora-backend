/** Android App Links + password autofill association for restora.live: declares the Play app as this domain's login app, so credentials saved for restora.live are offered inside the app. Keep fingerprints in sync with restora-web public/android-assetlinks.json. */
const androidAssetlinks = () =>
  JSON.stringify([
    // The Android manifest includes this list, so it must identify the web origins too.
    { relation: ['delegate_permission/common.get_login_creds'], target: { namespace: 'web', site: 'https://restora.live' } },
    { relation: ['delegate_permission/common.get_login_creds'], target: { namespace: 'web', site: 'https://app.restora.live' } },
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: {
        namespace: 'android_app',
        package_name: 'app.restora.live',
        sha256_cert_fingerprints: [
          '08:18:AF:74:F9:45:1B:2B:78:C5:7D:22:D5:7D:D4:92:B8:6C:43:02:93:50:4F:62:38:BA:90:28:D9:B3:AE:E5',
          '02:A4:D9:18:DD:F7:AA:2A:B8:46:53:A8:AA:2C:26:C8:1B:0D:F8:8A:75:DF:71:2A:B5:47:C9:AC:E8:F2:13:27',
          'E0:0F:9C:F1:89:6D:CC:81:98:F0:13:C8:CF:18:30:8B:C8:B0:5B:EB:F8:3A:8C:1A:BC:F5:82:69:FD:30:40:7C',
        ],
      },
    },
  ]);

export default androidAssetlinks;

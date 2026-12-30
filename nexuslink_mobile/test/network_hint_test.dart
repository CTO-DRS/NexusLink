import 'package:flutter_test/flutter_test.dart';
import 'package:nexuslink_mobile/domain/network_hint.dart';

void main() {
  test('بيانات الجوال وحدها ⇐ noWifi (بلاغ المالك: 5G)', () {
    expect(diagnoseNetwork(const [IfaceIp('rmnet_data0', '10.45.3.9')], '192.168.1.23'), NetHint.noWifi);
    expect(diagnoseNetwork(const [IfaceIp('ccmni1', '100.70.1.2')], '192.168.1.23'), NetHint.noWifi);
    expect(diagnoseNetwork(const [], '192.168.1.23'), NetHint.noWifi);
  });

  test('نفس Wi-Fi ⇐ none', () {
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '192.168.1.40'), IfaceIp('rmnet0', '10.1.1.1')], '192.168.1.23'),
        NetHint.none);
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '10.0.7.4')], '10.0.0.5'), NetHint.none);
  });

  test('Wi-Fi آخر ⇐ otherSubnet', () {
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '192.168.0.40')], '192.168.1.23'), NetHint.otherSubnet);
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '192.168.0.40')], '10.0.0.5'), NetHint.otherSubnet);
  });

  test('عنوان كمبيوتر عام/VPN أو اسم مضيف ⇐ لا نخمّن', () {
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '192.168.1.40')], '26.214.87.132'), NetHint.none);
    expect(diagnoseNetwork(const [IfaceIp('wlan0', '192.168.1.40')], 'my-pc.local'), NetHint.none);
  });

  test('مفاتيح الترجمة', () {
    expect(netHintKey(NetHint.noWifi), 'connect.netNoWifi');
    expect(netHintKey(NetHint.otherSubnet), 'connect.netOtherSubnet');
    expect(netHintKey(NetHint.none), isNull);
  });
}

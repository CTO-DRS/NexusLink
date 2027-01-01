import com.nexuslink.mobile.NexusCoreNative;
import java.util.Arrays;
public class JniRoundTrip {
  static int fail = 0;
  static void ok(String n, boolean c) { System.out.println((c ? "✓ " : "✗ ") + n); if (!c) fail++; }
  public static void main(String[] a) {
    ok("protocolVersion = 1", NexusCoreNative.protocolVersion() == 1);
    long hc = NexusCoreNative.handshakeNew(), hs = NexusCoreNative.handshakeNew();
    byte[] cp = NexusCoreNative.handshakePublic(hc), cn = NexusCoreNative.handshakeNonce(hc);
    byte[] sp = NexusCoreNative.handshakePublic(hs), sn = NexusCoreNative.handshakeNonce(hs);
    ok("public 32 / nonce 16", cp.length == 32 && cn.length == 16);
    byte[] sid = {1,2,3,4,5,6,7,8};
    long cli = NexusCoreNative.establish(hc, sp, sn, true, sid);
    long srv = NexusCoreNative.establish(hs, cp, cn, false, sid);
    ok("establish both sides", cli != 0 && srv != 0);
    byte[] body = NexusCoreNative.encodeMsg("clip:set", "[\"مرحبا\",1]");
    ok("encodeMsg", body != null);
    ok("encodeMsg rejects 65 Arabic chars", NexusCoreNative.encodeMsg("ع".repeat(65), "[]") == null);
    byte[] w = NexusCoreNative.send(cli, 4, 5, 1, 0, body);
    byte[] r = NexusCoreNative.receive(srv, w);
    ok("receive status 0 (new)", r != null && r[0] == 0);
    String dm = NexusCoreNative.decodeMsg(Arrays.copyOfRange(r, 27, r.length));
    ok("decodeMsg " + dm, dm != null && dm.contains("clip:set") && dm.contains("مرحبا"));
    ok("duplicate status 1", NexusCoreNative.receive(srv, w)[0] == 1);
    byte[] bad = w.clone(); bad[30] ^= 1;
    byte s1 = NexusCoreNative.receive(srv, bad)[0], s2 = NexusCoreNative.receive(srv, bad)[0], s3 = NexusCoreNative.receive(srv, bad)[0];
    ok("tamper 3,3,4(close)", s1 == 3 && s2 == 3 && s3 == 4);
    ok("resume proof equal", Arrays.equals(NexusCoreNative.resumeProof(cli, new byte[]{7}), NexusCoreNative.resumeProof(srv, new byte[]{7})));
    ok("bad handle -> null, no crash", NexusCoreNative.send(0, 4, 1, 0, 0, new byte[0]) == null);
    ok("bad frame type -> null", NexusCoreNative.send(cli, 99, 1, 0, 0, new byte[0]) == null);
    NexusCoreNative.endpointFree(cli); NexusCoreNative.endpointFree(srv);
    System.out.println(fail == 0 ? "\nJNI round-trip: نجاح" : "\n" + fail + " فشل");
    System.exit(fail == 0 ? 0 : 1);
  }
}

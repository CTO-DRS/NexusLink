import com.nexuslink.mobile.NexusCoreNative;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Base64;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * تشغيل بيني حقيقي: nexus-core (Rust عبر JNI، نفس رموز أندرويد) عميلًا
 * ضد خادم NexusWire بلغة TypeScript (nexuswire-server.ts) على WebSocket خام.
 * يثبت أن النواة المملوكة والخادم الحالي يتكلمان NexusWire v1 نفسه على السلك.
 */
public class JniInterop {
  static int fail = 0;
  static void ok(String n, boolean c) { System.out.println((c ? "✓ " : "✗ ") + n); if (!c) fail++; }
  static final LinkedBlockingQueue<byte[]> inbox = new LinkedBlockingQueue<>();
  static final int HELLO = 1, WELCOME = 2, MSG = 4, ACK = 5, JOIN = 10, JOINED = 11, GUARD = 4;

  static byte[] header(int type, int ch, int flags, int seq, int ack, byte[] sid, int len) {
    ByteBuffer b = ByteBuffer.allocate(26);
    b.put((byte) 0x4e).put((byte) 0x57).put((byte) 1).put((byte) type).put((byte) ch).put((byte) flags)
     .putInt(seq).putInt(ack).put(sid).putInt(len);
    return b.array();
  }
  static String str(Matcher m) { return m.find() ? m.group(1) : null; }
  static String field(String json, String k) { return str(Pattern.compile("\"" + k + "\"\\s*:\\s*\"([^\"]*)\"").matcher(json)); }

  static final java.util.List<byte[]> opened = new java.util.ArrayList<>();
  /** أول إطار مفتوح من النوع المطلوب خلال المهلة؛ غيره يبقى في الطابور المفتوح لا يُسقط. */
  static byte[] next(long ep, int type) throws Exception {
    long end = System.currentTimeMillis() + 5000;
    while (true) {
      for (int i = 0; i < opened.size(); i++) if (opened.get(i)[4] == type) return opened.remove(i);
      if (System.currentTimeMillis() >= end) return null;
      byte[] raw = inbox.poll(200, TimeUnit.MILLISECONDS);
      if (raw == null) continue;
      byte[] r = NexusCoreNative.receive(ep, raw);
      if (r != null && r[0] == 0 && r.length >= 27) opened.add(r);
    }
  }

  public static void main(String[] a) throws Exception {
    int port = Integer.parseInt(a[0]);
    WebSocket ws = HttpClient.newHttpClient().newWebSocketBuilder()
      .buildAsync(URI.create("ws://127.0.0.1:" + port + "/"), new WebSocket.Listener() {
        ByteBuffer acc = ByteBuffer.allocate(0);
        public CompletionStage<?> onBinary(WebSocket w, ByteBuffer data, boolean last) {
          ByteBuffer n = ByteBuffer.allocate(acc.remaining() + data.remaining()); n.put(acc).put(data).flip(); acc = n;
          if (last) { byte[] f = new byte[acc.remaining()]; acc.get(f); inbox.add(f); acc = ByteBuffer.allocate(0); }
          w.request(1); return null;
        }
      }).get(5, TimeUnit.SECONDS);
    ok("WebSocket خام مفتوح على خادم TS", ws != null);

    long hs = NexusCoreNative.handshakeNew();
    byte[] pub = NexusCoreNative.handshakePublic(hs), nonce = NexusCoreNative.handshakeNonce(hs);
    byte[] hello = ("{\"pub\":\"" + Base64.getEncoder().encodeToString(pub) + "\",\"nonce\":\""
      + Base64.getEncoder().encodeToString(nonce) + "\"}").getBytes(StandardCharsets.UTF_8);
    byte[] helloFrame = new byte[26 + hello.length];
    System.arraycopy(header(HELLO, 0, 0, 0, 0, new byte[8], hello.length), 0, helloFrame, 0, 26);
    System.arraycopy(hello, 0, helloFrame, 26, hello.length);
    ws.sendBinary(ByteBuffer.wrap(helloFrame), true).get();

    byte[] welcome = inbox.poll(5, TimeUnit.SECONDS);
    ok("welcome صريح من الخادم", welcome != null && welcome[3] == WELCOME);
    String wj = new String(Arrays.copyOfRange(welcome, 26, welcome.length), StandardCharsets.UTF_8);
    byte[] spub = Base64.getDecoder().decode(field(wj, "pub")), snonce = Base64.getDecoder().decode(field(wj, "nonce"));
    byte[] sid = java.util.HexFormat.of().parseHex(field(wj, "session"));
    long ep = NexusCoreNative.establish(hs, spub, snonce, true, sid);
    ok("مصافحة X25519/HKDF بالنواة مع خادم TS", ep != 0);

    ws.sendBinary(ByteBuffer.wrap(NexusCoreNative.sendControl(ep, JOIN, 0, 0,
      "{\"channel\":\"guard\"}".getBytes(StandardCharsets.UTF_8))), true).get();
    byte[] joined = next(ep, JOINED);
    ok("join مختوم بالنواة ← joined يفتحه Rust (AES-GCM متوافق)", joined != null
      && new String(joined, 27, joined.length - 27, StandardCharsets.UTF_8).contains("guard"));

    byte[] hi = next(ep, MSG);
    String hiJson = hi == null ? null : NexusCoreNative.decodeMsg(Arrays.copyOfRange(hi, 27, hi.length));
    ok("guard:hello من الخادم يُفك: " + hiJson, hiJson != null && hiJson.contains("guard:hello"));

    byte[] body = NexusCoreNative.encodeMsg("guard:echo", "[{\"n\":7,\"t\":\"مرحبا\"}]");
    ws.sendBinary(ByteBuffer.wrap(NexusCoreNative.send(ep, MSG, GUARD, 1, 0, body)), true).get();
    byte[] rep = next(ep, MSG);
    String repJson = rep == null ? null : NexusCoreNative.decodeMsg(Arrays.copyOfRange(rep, 27, rep.length));
    ok("emit بـ ack ← رد $ack من معالج TS: " + repJson, repJson != null && repJson.contains("$ack")
      && repJson.contains("\"n\":7") && repJson.contains("مرحبا"));

    // عبث: إطار مختوم معدّل لا يُنفذ (الخادم يعدّه ويسقطه، والعداد يظهر في الحارس)
    byte[] bad = NexusCoreNative.send(ep, MSG, GUARD, 1, 0, body); bad[30] ^= 1;
    ws.sendBinary(ByteBuffer.wrap(bad), true).get();
    ok("إطار معبوث لا يعود برد", next(ep, MSG) == null);

    NexusCoreNative.endpointFree(ep);
    ws.sendClose(WebSocket.NORMAL_CLOSURE, "done");
    System.out.println(fail == 0 ? "\nnexus-core ↔ TS NexusWire: تشغيل بيني ناجح" : "\n" + fail + " فشل");
    System.exit(fail == 0 ? 0 : 1);
  }
}

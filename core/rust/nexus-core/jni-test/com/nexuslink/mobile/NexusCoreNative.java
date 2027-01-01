package com.nexuslink.mobile;
public final class NexusCoreNative {
  static { System.load(System.getProperty("nexus.lib")); }
  public static native int protocolVersion();
  public static native long handshakeNew();
  public static native byte[] handshakePublic(long h);
  public static native byte[] handshakeNonce(long h);
  public static native void handshakeFree(long h);
  public static native long establish(long h, byte[] peerPub, byte[] peerNonce, boolean isClient, byte[] session);
  public static native byte[] send(long s, int type, int channel, int flags, int ack, byte[] plaintext);
  public static native byte[] sendControl(long s, int type, int channel, int ack, byte[] plaintext);
  public static native byte[] receive(long s, byte[] raw);
  public static native void noteAckSent(long s, int channel, int seq);
  public static native byte[] resumeProof(long s, byte[] nonce);
  public static native void endpointFree(long s);
  public static native byte[] encodeMsg(String event, String argsJson);
  public static native String decodeMsg(byte[] payload);
}

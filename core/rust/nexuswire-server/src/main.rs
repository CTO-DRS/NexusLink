//! خادم NexusWire المملوك مستقلًا (للتجربة والتحقق). الإنتاج يضمّنه سطح المكتب لاحقًا.
//!   NEXUS_NEXUSWIRE_PORT=3017 nexuswire-server
use std::sync::Arc;

use nexuswire_server::{EchoGuard, Hub, Server};

fn main() {
    let port: u16 = std::env::var("NEXUS_NEXUSWIRE_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(3017);
    let mut hub = Hub::new();
    hub.register("guard", Arc::new(EchoGuard::default()));
    let server = Server::new(hub);
    match server.listen(port) {
        Ok(addr) => println!("[nexuswire-rs] NexusWire v1 على {addr} (nexus-core)"),
        Err(e) => { eprintln!("[nexuswire-rs] فشل الاستماع: {e}"); std::process::exit(1); }
    }
    loop { std::thread::park(); }
}

// The Claude widget connector's way in for this Mac (Master 1.91): a Unix socket, never a network port. Rules:
// WidgetConnCore.swift. Used by WidgetConn.swift; no App, no windows, so tests/widgetconn-test.sh runs it on its own.
// - The socket sits in its own folder (made 0700, and refused when it is a link or someone else's), the socket file is 0600,
//   and each connection's peer must be this same user (getpeereid). A browser or another computer can never reach it.
// - One line in (at most 64 KB, 5 s), one line out, then the connection closes. At most 4 at once.
// - A stale socket file left by a crash is replaced; anything else at that path (a file, a link) is refused, never removed.
// Socket work never runs on the main thread.
import Darwin
import Foundation

final class WidgetConnSocket {
  let folder: String, path: String
  private let q = DispatchQueue(label: "ps.widgetconn.socket", qos: .utility)
  private let connQ = DispatchQueue(label: "ps.widgetconn.socket.conn", qos: .utility, attributes: .concurrent)
  private let mu = NSLock()
  private var active = 0
  private var fd: Int32 = -1
  private var source: DispatchSourceRead?
  /// (one line, reply): called on a background queue; reply exactly once.
  private let handler: (Data, @escaping (Data) -> Void) -> Void

  init(folder: String, path: String, handler: @escaping (Data, @escaping (Data) -> Void) -> Void) {
    self.folder = folder; self.path = path; self.handler = handler
  }

  /// nil when listening, else why not.
  func start() -> String? {
    q.sync { open() }
  }
  func stop() {
    q.sync {
      source?.cancel(); source = nil
      if fd >= 0 { fd = -1; Self.removeOwnSocket(path) }
    }
  }

  /// Unlinks the path only when it is a socket owned by this user (never a file or a link someone put there).
  static func removeOwnSocket(_ path: String) {
    var st = stat()
    if lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFSOCK, st.st_uid == getuid() { unlink(path) }
  }

  private func open() -> String? {
    if fd >= 0 { return nil }
    // The folder: made private, or refused when it is not a plain folder of this user's.
    mkdir(folder, 0o700)
    var st = stat()
    guard lstat(folder, &st) == 0, (st.st_mode & S_IFMT) == S_IFDIR, st.st_uid == getuid() else { return "The widget folder is not Master's own." }
    if (st.st_mode & 0o077) != 0 { chmod(folder, 0o700) }
    // The path: free, or a stale socket of ours (replaced). Anything else stays and we do not listen.
    if lstat(path, &st) == 0 {
      guard (st.st_mode & S_IFMT) == S_IFSOCK, st.st_uid == getuid() else { return "Something else is at the widget socket's place." }
      unlink(path)
    }
    let s = socket(AF_UNIX, SOCK_STREAM, 0)
    guard s >= 0 else { return "Master could not open a socket." }
    var yes: Int32 = 1
    setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8)
    guard bytes.count < MemoryLayout.size(ofValue: addr.sun_path) else { close(s); return "The widget socket's path is too long." }
    withUnsafeMutableBytes(of: &addr.sun_path) { p in for (i, b) in bytes.enumerated() { p[i] = b }; p[bytes.count] = 0 }
    addr.sun_len = UInt8(MemoryLayout<sockaddr_un>.size)
    let bound = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(s, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
    guard bound == 0 else { close(s); return "Master could not open the widget socket (error \(errno))." }
    chmod(path, 0o600)
    guard Darwin.listen(s, 8) == 0 else { close(s); unlink(path); return "Master could not open the widget socket." }
    _ = fcntl(s, F_SETFL, fcntl(s, F_GETFL) | O_NONBLOCK)
    let src = DispatchSource.makeReadSource(fileDescriptor: s, queue: q)
    src.setEventHandler { [weak self] in self?.acceptAll(s) }
    src.setCancelHandler { close(s) }
    src.resume()
    fd = s; source = src
    return nil
  }

  private func acceptAll(_ s: Int32) {
    while true {
      let c = accept(s, nil, nil)
      if c < 0 { return }
      var yes: Int32 = 1
      setsockopt(c, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
      _ = fcntl(c, F_SETFL, fcntl(c, F_GETFL) & ~O_NONBLOCK)
      var uid: uid_t = 0, gid: gid_t = 0
      guard getpeereid(c, &uid, &gid) == 0, uid == getuid() else { close(c); continue }   // this user only
      var tv = timeval(tv_sec: 5, tv_usec: 0)
      setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
      setsockopt(c, SOL_SOCKET, SO_SNDTIMEO, &tv, socklen_t(MemoryLayout<timeval>.size))
      mu.lock(); let busy = active >= 4; if !busy { active += 1 }; mu.unlock()
      if busy {
        connQ.async { Self.write(c, WidgetConnCore.localAnswer(status: 503, body: WidgetConnCore.unavailable)); close(c) }
        continue
      }
      connQ.async { [weak self] in self?.serve(c) }
    }
  }

  /// Round 1 review (12): encodes the answer and hands it to `reply` on the connection queue, never on the caller's thread
  /// (the main thread, for the page's answers). `reply` writes and closes there too (serve's finish).
  func answer(_ reply: @escaping (Data) -> Void, status: Int, body: Any) { connQ.async { reply(WidgetConnCore.localAnswer(status: status, body: body)) } }
  /// The same with no socket at hand (it was closed meanwhile): its own background queue.
  static func answer(_ reply: @escaping (Data) -> Void, status: Int, body: Any) {
    DispatchQueue.global(qos: .utility).async { reply(WidgetConnCore.localAnswer(status: status, body: body)) }
  }

  private func serve(_ c: Int32) {
    var buf = Data()
    var chunk = [UInt8](repeating: 0, count: 16_384)
    while buf.count <= WidgetConnCore.maxFrame, !buf.contains(0x0a) {
      let n = recv(c, &chunk, chunk.count, 0)
      if n <= 0 { break }
      buf.append(contentsOf: chunk[0..<n])
    }
    // Round 1 review (12): the write (which can wait on a slow reader up to its 5 s send timeout) and the close always run on
    // the connection queue, whichever thread answered.
    let finish = { [weak self, connQ] (d: Data) in
      connQ.async {
        Self.write(c, d); close(c)
        self?.mu.lock(); self?.active -= 1; self?.mu.unlock()
      }
    }
    guard let nl = buf.firstIndex(of: 0x0a), buf.distance(from: buf.startIndex, to: nl) <= WidgetConnCore.maxFrame else {
      finish(WidgetConnCore.localAnswer(status: buf.isEmpty ? 400 : 413, body: ["error": "bad request"])); return
    }
    var once = false
    let lock = NSLock()
    handler(Data(buf[buf.startIndex..<nl])) { d in
      lock.lock(); let first = !once; once = true; lock.unlock()
      if first { finish(d) }
    }
  }

  static func write(_ fd: Int32, _ d: Data) {
    d.withUnsafeBytes { (p: UnsafeRawBufferPointer) in
      var off = 0
      while off < p.count {
        let n = Darwin.send(fd, p.baseAddress! + off, p.count - off, 0)
        if n <= 0 { return }
        off += n
      }
    }
  }
}

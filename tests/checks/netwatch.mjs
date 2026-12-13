// Loaded into every Node.js process of the app by session.mts. Writes down each attempt to reach
// anything outside this PC: connections, name lookups and datagrams.
import dgram from "node:dgram";
import dns from "node:dns";
import { appendFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const file = process.env.LMV_NETWATCH_FILE;
const own = /^(127\.|::1$|::ffff:127\.|localhost$|0\.0\.0\.0$|::$)/i;

function note(what, host) {
  if (!host || own.test(String(host))) return;
  appendFileSync(file, `${what} ${host} (${process.argv.slice(1, 3).join(" ")})\n`);
}

if (file) {
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function (...args) {
    const [options, host] = Array.isArray(args[0]) ? args[0] : args;
    if (options && typeof options === "object") {
      if (!options.path) note("connect", options.host ?? "localhost");
    } else if (typeof options === "number") note("connect", host);
    return connect.apply(this, args);
  };
  const send = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function (...args) {
    note(
      "datagram",
      args.find((a) => typeof a === "string" && /^[\w.:-]+$/.test(a)),
    );
    return send.apply(this, args);
  };
  for (const target of [dns, dns.promises])
    for (const name of Object.keys(target)) {
      if (!/^(lookup|resolve\w*|reverse)$/.test(name) || typeof target[name] !== "function")
        continue;
      const original = target[name];
      target[name] = function (host, ...rest) {
        note("lookup", host);
        return original.call(this, host, ...rest);
      };
    }
  syncBuiltinESMExports();
}

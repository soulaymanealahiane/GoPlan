import { lookup } from "node:dns";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";

// Validate the addresses supplied to the socket, so a second DNS lookup cannot
// change the destination between policy validation and connection.
export const publicAddress = (value) => {
  const address = ipaddr.process(value);
  return (
    address.range() === "unicast" &&
    (address.kind() === "ipv4" || address.match(ipaddr.parse("2000::"), 3))
  );
};
const dispatcher = new Agent({
  connect: {
    lookup(host, options, callback) {
      lookup(host, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error);
        if (
          !addresses.length ||
          addresses.some((a) => !publicAddress(a.address))
        )
          return callback(new Error("Research destination is unavailable."));
        if (options.all) return callback(null, addresses);
        callback(null, addresses[0].address, addresses[0].family);
      });
    },
  },
});
export const publicFetch = (url, options) =>
  fetch(url, { ...options, dispatcher });

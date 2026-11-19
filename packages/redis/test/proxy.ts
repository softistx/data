import type { Socket } from 'bun';

/** A TCP proxy in front of the spec's Redis, to cut and restore the network. */
export function proxy(target: URL, port = 0) {
	type Pipe = { upstream: Promise<Socket> };
	return Bun.listen<Pipe>({
		hostname: '127.0.0.1',
		port,
		socket: {
			open(client) {
				client.data = {
					upstream: Bun.connect({
						hostname: target.hostname,
						port: Number(target.port),
						socket: {
							data: (_up, bytes) => void client.write(bytes),
							close: () => void client.end(),
						},
					}),
				};
			},
			data: (client, bytes) =>
				void client.data.upstream.then((up) => up.write(bytes)),
			close: (client) => void client.data.upstream.then((up) => up.end()),
		},
	});
}

import type { Socket } from 'bun';

/** A TCP proxy in front of the spec's Redis, to cut and restore the network. */
export function proxy(
	target: URL,
	port = 0,
	/** `false` drops what the server answers: connected, then silent. */
	replies: () => boolean = () => true,
) {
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
							data: (_up, bytes) => {
								if (replies()) client.write(bytes);
							},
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

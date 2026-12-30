/** A small server speaking `clamd`'s protocol, as far as the specs need. */
import { createServer, type Server, type Socket } from 'node:net';

export interface Received {
	command: string;
	/** The size of each INSTREAM frame. */
	frames: number[];
	body: Buffer[];
	closed: Promise<void>;
}

export interface Behaviour {
	/** The reply to a finished command; `undefined` never answers. */
	reply?: string | undefined;
	/** Answer `reply` as soon as this many bytes of the body are in, then close. */
	replyAfter?: number;
	/** Close without a reply once the command, or this many bytes, is in. */
	closeAfter?: number;
	/** Read nothing: the client's buffers fill. */
	stall?: boolean;
}

export interface FakeClamd {
	readonly port: number;
	readonly received: Received[];
	readonly sockets: Set<Socket>;
	stop(): Promise<void>;
}

function serve(socket: Socket, behaviour: Behaviour, received: Received): void {
	let pending = Buffer.alloc(0);
	let size = 0;
	let done = false;
	const answer = () => {
		done = true;
		if (behaviour.reply !== undefined) socket.end(`${behaviour.reply}\0`);
	};
	const enough = () => {
		if (behaviour.closeAfter !== undefined && size >= behaviour.closeAfter) {
			done = true;
			socket.destroy();
		} else if (
			behaviour.replyAfter !== undefined &&
			size >= behaviour.replyAfter
		) {
			done = true;
			// Closed with bytes unread, as `clamd` does past its limit.
			socket.end(`${behaviour.reply}\0`, () => socket.destroy());
		}
		return done;
	};
	socket.on('data', (data: Buffer) => {
		if (done) return;
		pending = Buffer.concat([pending, data]);
		if (received.command === '') {
			const end = pending.indexOf(0);
			if (end === -1) return;
			received.command = pending.subarray(0, end).toString();
			pending = pending.subarray(end + 1);
			if (received.command !== 'zINSTREAM') {
				if (!enough()) answer();
				return;
			}
		}
		while (!enough() && pending.length >= 4) {
			const length = pending.readUInt32BE(0);
			if (length === 0) return answer();
			if (pending.length < 4 + length) return;
			received.frames.push(length);
			received.body.push(pending.subarray(4, 4 + length));
			size += length;
			pending = pending.subarray(4 + length);
		}
	});
}

export async function fakeClamd(
	behaviour: Behaviour = { reply: 'stream: OK' },
	listen: { host: string } | { path: string } = { host: '127.0.0.1' },
): Promise<FakeClamd> {
	const received: Received[] = [];
	const sockets = new Set<Socket>();
	const server: Server = createServer((socket) => {
		sockets.add(socket);
		socket.on('error', () => {});
		const one: Received = {
			command: '',
			frames: [],
			body: [],
			closed: new Promise((resolve) => socket.once('close', () => resolve())),
		};
		received.push(one);
		if (behaviour.stall) socket.pause();
		else serve(socket, behaviour, one);
	});
	await new Promise<void>((resolve) =>
		'path' in listen
			? server.listen(listen.path, resolve)
			: server.listen(0, listen.host, resolve),
	);
	const bound = server.address();
	return {
		port: typeof bound === 'object' && bound ? bound.port : 0,
		received,
		sockets,
		async stop() {
			for (const socket of sockets) socket.destroy();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		},
	};
}

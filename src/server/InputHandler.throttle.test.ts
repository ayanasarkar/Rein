import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { InputHandler } from "./InputHandler.ts"
import type { PlatformInjector } from "./types.ts"

// Force the stub injector so these tests never touch real input devices.
vi.mock("node:os", async (importOriginal) => {
	const real = await importOriginal<typeof import("node:os")>()
	return { ...real, default: { ...real, platform: () => "other" } }
})

type Pair = [number, number]

/** Handler wired to a recording injector. Acceleration is off so deltas pass through 1:1. */
function setup(throttleMs = 8) {
	const handler = new InputHandler({ acceleration: false }, throttleMs)
	const moves: Pair[] = []
	const wheels: Pair[] = []
	const axes: Array<[string, number, number]> = []
	const injector: PlatformInjector = {
		updateConfig: () => {},
		injectMouseMove: (dx: number, dy: number) => {
			moves.push([dx, dy])
		},
		injectMouseAbsolute: () => {},
		injectMouseButton: () => {},
		injectMouseWheel: (dx: number, dy: number) => {
			wheels.push([dx, dy])
		},
		injectKey: () => {},
		injectCombo: () => {},
		injectText: () => {},
		injectTouch: () => {},
		injectGamepadButton: () => {},
		injectGamepadAxis: (axis: "ls" | "rs", ax: number, ay: number) => {
			axes.push([axis, ax, ay])
		},
		destroy: () => {},
	}
	;(handler as unknown as { injector: PlatformInjector }).injector = injector

	const move = (dx: number, dy: number) =>
		handler.handleMessage({ type: "move", dx, dy })
	const scroll = (dx: number, dy: number) =>
		handler.handleMessage({ type: "scroll", dx, dy })
	const axis = (name: "ls" | "rs", ax: number, ay: number) =>
		handler.handleMessage({ type: "gamepad-axis", axis: name, ax, ay })
	return { handler, moves, wheels, axes, move, scroll, axis }
}

const total = (pairs: Pair[]): Pair => [
	pairs.reduce((sum, [x]) => sum + x, 0),
	pairs.reduce((sum, [, y]) => sum + y, 0),
]

describe("InputHandler move/scroll throttling", () => {
	beforeEach(() => {
		vi.useFakeTimers()
		// Start well past 0 so the first event is outside the throttle window.
		vi.setSystemTime(1_000)
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it("injects the first move immediately", async () => {
		const { moves, move } = setup()

		await move(10, 0)

		expect(moves).toEqual([[10, 0]])
	})

	it("sums moves that arrive inside the throttle window instead of dropping them", async () => {
		const { moves, move } = setup()

		for (let i = 0; i < 5; i++) {
			await move(10, 0)
		}
		expect(moves).toEqual([[10, 0]])

		vi.advanceTimersByTime(8)

		expect(moves).toEqual([
			[10, 0],
			[40, 0],
		])
		expect(total(moves)).toEqual([50, 0])
	})

	it("sums both axes independently", async () => {
		const { moves, move } = setup()

		await move(3, -4)
		await move(1, 2)
		await move(5, 5)
		vi.advanceTimersByTime(8)

		expect(moves).toEqual([
			[3, -4],
			[6, 7],
		])
	})

	it("sums scroll deltas the same way", async () => {
		const { wheels, scroll } = setup()

		for (let i = 0; i < 5; i++) {
			await scroll(0, 10)
		}
		vi.advanceTimersByTime(8)

		expect(wheels).toEqual([
			[0, 10],
			[0, 40],
		])
	})

	it("does not merge events that are further apart than the throttle window", async () => {
		const { moves, move } = setup()

		await move(10, 0)
		vi.advanceTimersByTime(20)
		await move(10, 0)

		expect(moves).toEqual([
			[10, 0],
			[10, 0],
		])
	})

	it("keeps move and scroll queues independent", async () => {
		const { moves, wheels, move, scroll } = setup()

		await move(1, 0)
		await scroll(0, 1)
		await move(2, 0)
		await scroll(0, 2)
		vi.advanceTimersByTime(8)

		expect(moves).toEqual([
			[1, 0],
			[2, 0],
		])
		expect(wheels).toEqual([
			[0, 1],
			[0, 2],
		])
	})

	it("injects nothing extra when queued deltas cancel out", async () => {
		const { moves, move } = setup()

		await move(10, 0)
		await move(5, 0)
		await move(-5, 0)
		vi.advanceTimersByTime(8)

		expect(moves).toEqual([[10, 0]])
	})

	it("still keeps only the latest gamepad axis position, which is absolute", async () => {
		const { axes, axis } = setup()

		await axis("ls", 0.1, 0.1)
		await axis("ls", 0.2, 0.2)
		await axis("ls", 0.5, 0.5)
		vi.advanceTimersByTime(8)

		expect(axes).toEqual([
			["ls", 0.1, 0.1],
			["ls", 0.5, 0.5],
		])
	})
})

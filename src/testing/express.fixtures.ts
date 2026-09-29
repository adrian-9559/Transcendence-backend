/**
 * Doble de `Response` de Express para tests unitarios: `status()` es
 * encadenable (`res.status(n).json(...)`), que es como lo usa `sendOk`.
 */
export interface FakeResponse {
	status: jest.Mock;
	json: jest.Mock;
	headersSent: boolean;
	locals: Record<string, unknown>;
}

export function fakeResponse(): FakeResponse {
	const res: Partial<FakeResponse> = { headersSent: false, locals: {} };
	const chainable = res as FakeResponse;
	res.status = jest.fn(() => chainable);
	res.json = jest.fn(() => chainable);
	return chainable;
}

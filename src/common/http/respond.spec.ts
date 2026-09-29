import { sendOk } from './respond';
import { fakeResponse } from '../../testing/express.fixtures';

describe('sendOk', () => {
	it('envuelve los datos en el sobre de éxito con 200 por defecto', () => {
		const res = fakeResponse();
		sendOk(res as never, { hola: 'mundo' });

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			success: true,
			data: { hola: 'mundo' },
			error: null,
		});
	});

	it('respeta un status explícito', () => {
		const res = fakeResponse();
		sendOk(res as never, { created: true }, 201);
		expect(res.status).toHaveBeenCalledWith(201);
	});
});

import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';
import { createWriteStream } from 'node:fs';

const BASE_ENDPOINT = 'https://www.bing.com/images/create';

export class BingImageClient {
	constructor(options) {
		this.headers = {
			Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
			'Accept-Language': 'en-US,en;q=0.9',
			'Cache-Control': 'max-age=0',
			'Content-Type': 'application/x-www-form-urlencoded',
			Referrer: BASE_ENDPOINT,
			Origin: new URL(BASE_ENDPOINT).origin,
			'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36 Edg/110.0.1587.63',
			Cookie: options.token,
		};
		this.options = {
			dir: process.cwd(),
			notify: false,
			...options,
		};
	}

	async getImages(prompt) {
		const encoded = encodeURIComponent(prompt);
		const response = await fetch(`${BASE_ENDPOINT}?q=${encoded}&rt=4&FORM=GENCRE`, {
			headers: this.headers,
			redirect: 'manual',
			method: 'POST',
			credentials: 'include',
		});

		let id = new URLSearchParams(response.url).get('id');

		await fetch(`${BASE_ENDPOINT}/create?q=${encoded}&rt=4&FORM=GENCRE&id=${id}`);

		if (!id) {
			const response2 = await fetch(`${BASE_ENDPOINT}?q=${encoded}&rt=3&FORM=GENCRE`, {
				headers: this.headers,
				redirect: 'manual',
				method: 'POST',
				credentials: 'include',
			});

			id = new URLSearchParams(response2.url).get('id');

			await fetch(`${BASE_ENDPOINT}?q=${encoded}&rt=3&FORM=GENCRE&id=${id}&nfy=1`, {
				headers: this.headers,
				method: 'GET',
			});

			if (this.options.notify) {
				await fetch(`${BASE_ENDPOINT}/async/notify/CreationComplete?rid=${id}&nfy=1`, {
					headers: this.headers,
					method: 'GET',
				});
			}

			if (!id) {
				throw new Error('Image ID was returned as null. You may have run out of boosts, or your cookie is invalid.');
			}
		}

		let attempts = 0;
		while (attempts < 120) {
			attempts++;
			const getimages = await fetch(`${BASE_ENDPOINT}/async/results/${id}?q=${encoded}`, {
				headers: this.headers,
				method: 'GET',
			});

			const respText = await getimages.text();

			if (respText === '') {
				await setTimeout(500);
			} else {
				const links = [...respText.matchAll(/src="([^"]+)"/g)];
				const array = [];

				for (let i = 0; i < links.length; i++) {
					array.push(links[i][1].replace(/tse[1234]\.mm\.bing\.net/, 'th.bing.com').replace(/\?.*/, ''));
				}

				return array;
			}
		}
		throw new Error('Timeout waiting for Bing Image Creator results.');
	}

	async downloadImages(urls) {
		for (let i = 0; i < urls.length; i++) {
			const response = await fetch(urls[i], {
				headers: this.headers,
				method: 'GET',
			});

			const file = createWriteStream(`${this.options.dir}/${i}.jpeg`);
			const webStreamToNode = Readable.from(response.body);
			await pipeline(webStreamToNode, file);
		}
	}
}

export default BingImageClient;

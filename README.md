# <img src="docs/img/logo.svg" width="36" alt=""> Partline

A store for spare parts, built from 3D models of your machines.

You upload a 3D file of a machine. Partline finds the parts in it, counts them
and draws a picture of each one. You type the prices. Your customers open the
machine, click the part they need and ask for a quote. You fill in the final
price, delivery cost and ship date, and they accept it on the same page.

There are no online payments. Money is handled the way you handle it today.

![A pump taken apart on screen, with one part in red and its price and stock beside it](docs/img/part.jpg)

**New here?** [Watch the setup guide](https://youtu.be/r1euG34ZEpw) or [read it](https://tycj.dev/blog/partline-spare-parts-store-guide/).

| | |
| --- | --- |
| ![The owner's list of parts with prices, stock and days to make](docs/img/prices.jpg) | ![A quote the buyer can accept or decline](docs/img/quote.jpg) |

The store, people and machines in the pictures are made up.

## Start it

You need Docker with Compose.

```sh
cp .env.example .env        # open .env and set PARTLINE_DB_PASSWORD to a long random value
docker compose up -d --build
```

Open http://localhost:8080.

The first start fills in a sample store: TYCJdev Parts, with a gear reducer, a
pump and three quotes. Sign in with:

| Who | Email | Password |
|---|---|---|
| Owner | owner@demo.partline | Partline-owner-1 |
| Salesperson | sales@demo.partline | Partline-sales-1 |
| Buyer | buyer@demo.partline | Partline-buyer-1 |

**For a real store**, set `PARTLINE_DEMO=false` in `.env` before the first
start. The first visit then asks you to create the owner account. Already
started with the sample? Copy the folder under a new name and start that copy:
Docker gives it its own empty database.

## Sell your first machine

1. Sign in as the owner and open **Machines**, then **Add a machine**.
2. Choose a 3D file: GLB, GLTF, OBJ, STL, FBX or 3MF. If your CAD program saves
   STEP files, export one of these from it.
3. Check the size Partline shows. If a gearbox comes out 2 metres long, pick the
   other unit.
4. Is everything one solid piece? Partline offers to cut it into its separate
   pieces. Give the machine a name and save.
5. Type a price, the stock and the days to make for each part. The grey numbers
   are rough suggestions from size and material. **Buyers never see them**: a
   part with no price says "Price on request".
6. Choose what buyers can do with each part: order it, only see it, or not see
   it at all.
7. Press **Publish**. Buyers see it at once.

**The model changed?** Open the machine, then **More**, then **Upload a changed
model**. Partline shows which parts it recognised, which are new and which are
gone before anything is saved. If a part only got a new name, say so and it
keeps its number, price and stock.

## Answer a quote

Open **Quotes** and pick one that says New. Change any price, add delivery, a
ship date and a message, then press **Send the quote**. The buyer sees it under
**My quotes** and can accept or decline. If they answer by phone, you can mark
it yourself. Every quote can be downloaded as a PDF.

Accepting a quote does not lower the stock. Change the stock number when the
parts leave the shelf.

## Who can do what

| | Owner | Salesperson | Buyer | No account |
|---|---|---|---|---|
| Browse machines and prices | yes | yes | yes | yes, unless you turn it off |
| Ask for a quote | yes | yes, for a client | yes | after signing in |
| Answer quotes | yes | yes | own quotes only: accept, decline, cancel | no |
| Present to a client, make a brochure | yes | yes | no | no |
| Drawing of a part with sizes | yes | yes | yes | yes |
| Add machines, set prices and stock | yes | no | no | no |
| People, settings | yes | no | no | no |

The server checks this on every request. When a part is set to "not see it",
the buyer's copy of the 3D file does not contain it either.

## Forgot a password

The owner can make a new-password link for anyone under **Settings, People**.
With email set up, people can also ask for one on the sign-in page. If the owner
is locked out, run this where Partline is installed:

```sh
docker compose exec web python -m partline_api.cli reset-password owner@example.com
```

## Email (optional)

Fill in your mail server under **Settings, Email**. You then get a message for
each new quote, and buyers get one when you answer. Without it everything still
works; links are shown on screen for you to copy.

## Put it online

Out of the box Partline only answers on the computer it runs on. To let
customers in:

1. Put it behind a web server that does HTTPS, such as Caddy or nginx.
2. In `.env`, set `PARTLINE_PUBLIC_URL` to your real address and
   `PARTLINE_COOKIE_SECURE=true`.
3. Set `PARTLINE_TRUSTED_PROXIES` to the address of that web server. Partline
   then sees each visitor's real address, which the wrong-password limit needs.
4. Do not put the sample store online: its passwords are written on this page.
   Start with `PARTLINE_DEMO=false`.

`PARTLINE_BIND` changes which network address Partline listens on. Leave it at
`127.0.0.1` when the web server is on the same computer.

## Back it up

Two things need saving together: the database and the uploaded models.

```sh
docker compose exec -T db pg_dump -U partline partline > partline.sql
docker compose cp web:/data ./partline-models
```

## What it does not do

- Take payments or make invoices.
- Lower the stock when a quote is accepted.
- Open STEP, SolidWorks or other CAD files directly.
- Replace a checked engineering drawing. Drawings show outside sizes only.

Very large models are slow: above about 2 million triangles, making a drawing
takes many seconds, so simplify the model first.

## For developers

FastAPI and Postgres behind, Vite and three.js in front.

```sh
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
pytest                                   # set PARTLINE_TEST_DATABASE_URL to run on Postgres
alembic upgrade head && python -m partline_api.demo
uvicorn partline_api.main:app --port 8080 --reload

cd frontend                              # in a second terminal
npm ci
npm run dev                              # http://localhost:5173
```

API pages: http://localhost:8080/api/docs

- `backend/partline_api/`: the server. `matching.py` recognises old parts in a
  new model, `glb.py` removes hidden parts from the buyer's 3D file, `routes/`
  holds the API.
- `backend/migrations/`: database changes.
- `frontend/src/`: the website. `store.js` is what buyers see, `editor.js` is
  the machine page for the owner, `pages.js` holds quotes, people and settings.

## Licence

MIT. See [LICENSE](LICENSE).

# AI Receptionist: going live

The AI answers the phone of a customer, tells callers what the customer wrote about the business, and takes messages.
Neqtra sets everything up on the Dograh voice server; the voice server handles the call itself.

## Once, for the platform

1. Run Dograh (tested with 1.55.0) at a public HTTPS address (`docker-compose.dograh.coolify.yml`). In Dograh, set the keys for speech recognition, voice and AI model.
2. Create an API key in Dograh. Set `DOGRAH_API_URL` and `DOGRAH_API_KEY` for the Neqtra API.
3. Set `API_URL` to the public address of the Neqtra API. Dograh reports finished calls there.
4. Keep `ENCRYPTION_KEY` unchanged. The voice server's access to Neqtra depends on it.
5. Run the API with its background jobs. They check every line each 5 minutes.

## For each customer number

1. Add the customer's phone account (for example Vobiz) in Dograh, and add the number to it.
2. At the phone company, attach the number to the application that Dograh uses.
3. In Neqtra, open **Admin > Phone** and approve the number once the customer has shown that it is theirs.
   The column "AI receptionist" then shows "Answering", or what is missing.
4. Call the number once and check that the call appears under **AI Receptionist**.

## Good to know

- Each started minute costs 2 AI credits (`CREDITS_PER_MINUTE` in `receptionist.service.ts`; the text in `ReceptionistPage.tsx` names it too).
- A call ends after 15 minutes.
- Without credits, a paid plan or an approval, the AI stops answering within 5 minutes, and it comes back by itself.
- It can't pass a call to a person or book appointments during a call. It takes a message and alerts the team.
- Dograh keeps its own recordings of calls. Neqtra doesn't delete those.

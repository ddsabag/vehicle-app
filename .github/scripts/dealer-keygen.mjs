// Dealer beta: the business codes' signing pair is made by worker/api/biz-keygen.mjs (ops), not here, so there is one key and one name.
// Its private line is the Worker secret BIZ_SIGNING_KEY (Dudu pastes it in Cloudflare); its public line goes into DEALER_PUB in index.html.
console.error("Use worker/api/biz-keygen.mjs (one key for the Worker and the app). Nothing was generated.");
process.exit(1);

# Cloudflare R2 Private Bucket Setup Guide (SADify)

Follow these steps to provision your private Cloudflare R2 bucket and connect it to Supabase Edge Functions for presigned uploads, HTTP Range audio streaming, and automatic deletion cleanup.

---

## 1. Create the Private R2 Bucket
1. Log into the [Cloudflare Dashboard](https://dash.cloudflare.com/) and open **R2 Object Storage**.
2. Click **Create bucket** and name it `sadify-media`.
3. Keep **Public Access disabled** — all audio and cover images are served exclusively through time-limited presigned URLs.

---

## 2. Configure the Bucket CORS Policy
1. Open the `sadify-media` bucket → **Settings → CORS Policy**.
2. Add the following JSON policy so browser previews and Capacitor WebViews can perform direct `PUT` uploads and `GET`/`HEAD` HTTP Range streaming:
   ```json
   [
     {
       "AllowedOrigins": [
         "http://localhost",
         "https://localhost",
         "http://localhost:5173",
         "http://localhost:5174",
         "capacitor://localhost"
       ],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag", "Content-Length", "Content-Range"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
3. **Important — Web Audio Sound Studio & Vercel Production Domain:** Once you deploy the web/PWA frontend to Vercel, return to **R2 Bucket → Settings → CORS Policy** and add your final Vercel production URL (for example, `"https://your-sadify-app.vercel.app"` and any custom domain) to `AllowedOrigins`. `AllowedOrigins` + `AllowedMethods: ["GET", "HEAD"]` is required both for Android/desktop uploads & playback **and** for the browser Web Audio API (`crossOrigin="anonymous"`) used by the **SADify Sound Studio** equalizer, effects, and live visualizer. Leaving out `"https://localhost"` breaks Android Capacitor APK uploads/playback, and leaving out your Vercel domain blocks browser audio processing & uploads on the hosted web app.

---

## 3. Generate an R2 API Token (Object Read & Write)
1. In **R2 Object Storage → Manage R2 API Tokens**, click **Create API Token**.
2. Choose **Object Read & Write** permissions scoped specifically to the `sadify-media` bucket.
3. Save the generated credentials:
   - **Account ID** (from the R2 overview sidebar / S3 endpoint URL `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`)
   - **Access Key ID**
   - **Secret Access Key**

---

## 4. Set Supabase Edge Function Secrets & Deploy
Run the following commands from your project root using the Supabase CLI:

```bash
npx supabase secrets set \
  R2_ACCOUNT_ID="YOUR_CLOUDFLARE_ACCOUNT_ID" \
  R2_ACCESS_KEY_ID="YOUR_R2_ACCESS_KEY_ID" \
  R2_SECRET_ACCESS_KEY="YOUR_R2_SECRET_ACCESS_KEY" \
  R2_BUCKET_NAME="sadify-media"

npx supabase functions deploy get-upload-url
npx supabase functions deploy get-stream-url
npx supabase functions deploy delete-r2-objects
```

---

## 5. How SADify Uses R2
- **Uploads (`get-upload-url`)**: Admin-only presigned `PUT` URLs (`900s` TTL) lock `Content-Type` (`audio/*` or `image/jpeg`), enforce the 100 MB per-track sanity cap, check `get_storage_stats()` quota (`9.8 GB` / `5,000` songs), and reject duplicate `file_hash` values before transfer.
- **Streaming & Covers (`get-stream-url`)**: Active-member presigned `GET` URLs (`7200s` for audio with native HTTP Range support; `21600s` for covers), cached client-side in `src/lib/urlCache.ts`.
- **Cleanup (`delete-r2-objects`)**: Automatically removes R2 objects when an admin deletes a song or if metadata persistence fails mid-upload.

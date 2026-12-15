package ca.adautocare.shopinvoice;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.pdf.PdfRenderer;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.print.PdfMaker;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.provider.Telephony;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Iterator;
import java.util.UUID;

import org.json.JSONObject;

/**
 * Shop Invoice Manager for Android.
 *
 * The whole app (the same code as the Windows version) lives in one web page bundled in assets/www.
 * It is served from https://appassets.androidplatform.net so the page gets a secure, permanent origin:
 * its data is kept in the phone's IndexedDB storage for that origin and survives app updates.
 * This class fills in what a plain web page can't do on a phone: camera and gallery pictures,
 * saving files to Downloads, printing, sharing PDFs, opening Mail and Messages, and the back button.
 */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String START_URL = "https://" + HOST + "/index.html";
    private static final int REQ_FILE = 41;

    private WebView web;
    /** Hidden web views making Drive PDFs; kept here so they aren't thrown away mid-job. */
    private final java.util.Set<WebView> offscreen = new java.util.HashSet<>();
    private FrameLayout root;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Window w = getWindow();
        // Draw behind the status and navigation bars (Android 15 requires it); we pad the page ourselves below.
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }

        root = new FrameLayout(this);
        web = new WebView(this);
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setSupportZoom(false);
        s.setSupportMultipleWindows(false);
        // Lets the page (served over https) reach the shop computer over plain http on the local Wi-Fi for syncing.
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " ShopInvoiceAndroid/" + versionName());
        web.addJavascriptInterface(new Bridge(), "AndroidApp");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new Chrome());

        if (state != null) web.restoreState(state);
        if (web.getUrl() == null) web.loadUrl(START_URL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        // Catch up with the shop computer when the app comes back to the screen.
        web.evaluateJavascript("window.__appResume && window.__appResume()", null);
    }

    @Override
    protected void onPause() {
        // Write any unsaved changes to the phone's storage right away, in case Android closes the app.
        web.evaluateJavascript("(window.__appPause || window.__flushNow || function () {})()", null);
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) { root.removeView(web); web.destroy(); }
        super.onDestroy();
    }

    /** Back closes an open pop-up first, then goes back a screen, then leaves the app. */
    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("(window.__androidBack && window.__androidBack()) || false", value -> {
            if ("true".equals(value)) return;
            if (web.canGoBack()) web.goBack();
            else finish();
        });
    }

    private String versionName() {
        try {
            PackageInfo p = getPackageManager().getPackageInfo(getPackageName(), 0);
            return p.versionName;
        } catch (Exception e) { return "?"; }
    }

    private void toast(String msg) { runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show()); }

    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[^\\w .()-]", "_").trim();
        return n.isEmpty() ? "file" : n;
    }

    private void open(Intent i) {
        try { startActivity(i); } catch (ActivityNotFoundException e) { toast("No app on this phone can open that."); }
    }

    // ---------------------------------------------------------------- page loading
    private class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            if (!HOST.equals(u.getHost())) return null;
            String path = u.getPath();
            if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
            if (path.contains("..")) return notFound();
            try {
                InputStream in = getAssets().open("www" + path);
                String ext = MimeTypeMap.getFileExtensionFromUrl(path);
                String mime = "html".equals(ext) ? "text/html" : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                WebResourceResponse r = new WebResourceResponse(mime == null ? "application/octet-stream" : mime, "UTF-8", in);
                r.setResponseHeaders(Collections.singletonMap("Cache-Control", "no-cache"));
                return r;
            } catch (IOException e) {
                return notFound();
            }
        }

        private WebResourceResponse notFound() {
            return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", Collections.<String, String>emptyMap(), null);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
            Uri u = req.getUrl();
            String scheme = u.getScheme() == null ? "" : u.getScheme().toLowerCase();
            if (HOST.equals(u.getHost())) return false;
            switch (scheme) {
                case "mailto":
                    open(new Intent(Intent.ACTION_SENDTO, u));
                    return true;
                case "sms":
                case "smsto": {
                    // sms:5551234567?body=Hello  ->  Messages with the text filled in
                    String s = u.toString();
                    int q = s.indexOf('?');
                    String number = s.substring(s.indexOf(':') + 1, q < 0 ? s.length() : q);
                    Intent i = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + number));
                    String body = q < 0 ? null : Uri.parse("x://y" + s.substring(q)).getQueryParameter("body");
                    if (body != null) i.putExtra("sms_body", body);
                    open(i);
                    return true;
                }
                case "tel":
                    open(new Intent(Intent.ACTION_DIAL, u));
                    return true;
                default:
                    // Any other web address opens in the phone's browser.
                    open(new Intent(Intent.ACTION_VIEW, u));
                    return true;
            }
        }
    }

    // ---------------------------------------------------------------- picking pictures and files
    private class Chrome extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = callback;
            cameraUri = null;

            String[] types = params.getAcceptTypes();
            boolean images = false;
            for (String t : types) if (t != null && t.startsWith("image")) images = true;

            boolean onlyImages = images;
            for (String t : types) if (t != null && !t.isEmpty() && !t.startsWith("image")) onlyImages = false;
            // Backup files (.db) have no standard type, so anything that isn't only pictures opens the full file picker.
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).setType(onlyImages ? "image/*" : "*/*");
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);

            Intent chooser = Intent.createChooser(pick, images ? "Add a picture" : "Choose a file");
            if (images) {
                // Offer the camera next to the gallery, e.g. for inspection photos.
                File photo = new File(SharedFiles.dir(MainActivity.this), "camera-" + System.currentTimeMillis() + ".jpg");
                cameraUri = SharedFiles.uriFor(photo);
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                cam.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                cam.setClipData(ClipData.newRawUri("photo", cameraUri));
                chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{cam});
            }
            try {
                startActivityForResult(chooser, REQ_FILE);
            } catch (ActivityNotFoundException e) {
                fileCallback = null;
                toast("No app on this phone can pick files.");
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != REQ_FILE || fileCallback == null) return;
        Uri[] picked = null;
        if (result == RESULT_OK) {
            List<Uri> list = new ArrayList<>();
            if (data != null && data.getClipData() != null) {
                ClipData c = data.getClipData();
                for (int i = 0; i < c.getItemCount(); i++) if (c.getItemAt(i).getUri() != null) list.add(c.getItemAt(i).getUri());
            }
            if (list.isEmpty() && data != null && data.getData() != null) list.add(data.getData());
            if (list.isEmpty() && cameraUri != null) {
                File f = SharedFiles.fileFor(this, cameraUri);
                if (f != null && f.length() > 0) list.add(cameraUri);
            }
            if (!list.isEmpty()) picked = list.toArray(new Uri[0]);
        }
        fileCallback.onReceiveValue(picked);
        fileCallback = null;
    }

    // ---------------------------------------------------------------- what the page can ask for
    private class Bridge {
        @JavascriptInterface
        public String version() { return versionName(); }

        @JavascriptInterface
        public void toast(String msg) { MainActivity.this.toast(msg); }

        // Files from the page arrive in pieces (a backup with photos can be tens of MB): begin, append..., finish.
        private final Map<String, FileOutputStream> open = new HashMap<>();
        private final Map<String, File> files = new HashMap<>();

        @JavascriptInterface
        public synchronized String fileBegin(String name) {
            try {
                File f = new File(SharedFiles.dir(MainActivity.this), safeName(name));
                String id = UUID.randomUUID().toString();
                open.put(id, new FileOutputStream(f));
                files.put(id, f);
                return id;
            } catch (IOException e) { return ""; }
        }

        @JavascriptInterface
        public synchronized boolean fileAppend(String id, String base64) {
            FileOutputStream os = open.get(id);
            if (os == null) return false;
            try { os.write(Base64.decode(base64, Base64.DEFAULT)); return true; }
            catch (Exception e) { return false; }
        }

        /** action "save": into Downloads/Shop Invoices. action "share": the share sheet. Returns "ok:<where>" or "error:<why>". */
        @JavascriptInterface
        public synchronized String fileFinish(String id, String action, String mime, String subject, String text) {
            FileOutputStream os = open.remove(id);
            File f = files.remove(id);
            if (os == null || f == null) return "error:Nothing to save";
            try { os.close(); } catch (IOException e) { return "error:" + e.getMessage(); }
            String type = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
            if ("share".equals(action)) {
                runOnUiThread(() -> shareUri(SharedFiles.uriFor(f), type, null, subject, text, "Send " + f.getName()));
                return "ok:shared";
            }
            return saveToDownloads(f, type);
        }

        /**
         * Web requests to other addresses (the shop computer on the Wi-Fi, the VIN lookup) are made here by Android
         * rather than by the page, so the browser engine's rules about local-network and cross-site requests
         * can't get in the way. The answer comes back through window.__httpDone(id, status, type, base64, error).
         */
        @JavascriptInterface
        public void http(String id, String method, String url, String headersJson, String bodyBase64) {
            new Thread(() -> {
                int status = 0;
                String type = "", body = "", error = "", location = "";
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(180000);
                    c.setRequestMethod(method == null || method.isEmpty() ? "GET" : method);
                    c.setUseCaches(false);
                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject h = new JSONObject(headersJson);
                        for (Iterator<String> it = h.keys(); it.hasNext(); ) { String k = it.next(); c.setRequestProperty(k, h.optString(k)); }
                    }
                    if (bodyBase64 != null && !bodyBase64.isEmpty()) {
                        byte[] bytes = Base64.decode(bodyBase64, Base64.DEFAULT);
                        c.setDoOutput(true);
                        c.setFixedLengthStreamingMode(bytes.length);
                        try (OutputStream os = c.getOutputStream()) { os.write(bytes); }
                    }
                    status = c.getResponseCode();
                    type = c.getContentType() == null ? "" : c.getContentType();
                    location = c.getHeaderField("Location") == null ? "" : c.getHeaderField("Location");
                    InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    if (in != null) {
                        try (InputStream is = in; java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream()) {
                            copy(is, bo);
                            body = Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
                        }
                    }
                } catch (Exception e) {
                    status = 0;
                    error = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
                } finally {
                    if (c != null) c.disconnect();
                }
                String js = "window.__httpDone && window.__httpDone(" + JSONObject.quote(id) + "," + status + "," + JSONObject.quote(type) + ","
                        + JSONObject.quote(body) + "," + JSONObject.quote(error) + "," + JSONObject.quote(location) + ")";
                runOnUiThread(() -> web.evaluateJavascript(js, null));
            }).start();
        }

        /** Opens a web address in the phone's browser (used for signing in to Google, which isn't allowed inside apps' web views). */
        @JavascriptInterface
        public void openUrl(String url) {
            runOnUiThread(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); }
                catch (Exception e) { MainActivity.this.toast("No web browser found on this phone."); }
            });
        }

        /**
         * Google sign-in sends the browser back to http://127.0.0.1:<port>/?code=... when you approve access.
         * This listens on that port (on the phone only), answers with a "go back to the app" page, and hands the
         * answer to the page through window.__oauthDone(port, pathAndQuery). Returns the port, or 0 if it couldn't listen.
         */
        @JavascriptInterface
        public int oauthListen() {
            final java.net.ServerSocket server;
            try { server = new java.net.ServerSocket(0, 4, java.net.InetAddress.getByName("127.0.0.1")); server.setSoTimeout(10 * 60 * 1000); }
            catch (Exception e) { return 0; }
            final int port = server.getLocalPort();
            new Thread(() -> {
                try (java.net.ServerSocket ss = server) {
                    while (true) {
                        try (java.net.Socket sock = ss.accept()) {
                            sock.setSoTimeout(10000);
                            java.io.BufferedReader rd = new java.io.BufferedReader(new java.io.InputStreamReader(sock.getInputStream(), "UTF-8"));
                            String line = rd.readLine();
                            String target = line != null && line.split(" ").length > 1 ? line.split(" ")[1] : "/";
                            boolean answer = target.contains("code=") || target.contains("error=");
                            String page = answer
                                    ? "<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><title>Shop Invoice Manager</title>"
                                      + "<body style='font-family:sans-serif;padding:32px;text-align:center;background:#111;color:#eee'>"
                                      + "<h2>" + (target.contains("code=") ? "Google Drive is connected" : "Google Drive wasn't connected") + "</h2>"
                                      + "<p>You can go back to Shop Invoice Manager now.</p>"
                                      + "<p><a href='intent://drive#Intent;scheme=shopinvoice;package=" + getPackageName() + ";end' "
                                      + "style='display:inline-block;padding:14px 22px;background:#c2410c;color:#fff;border-radius:10px;text-decoration:none;font-weight:bold'>Back to the app</a></p></body>"
                                    : "Not found";
                            byte[] out = page.getBytes("UTF-8");
                            OutputStream os = sock.getOutputStream();
                            os.write(((answer ? "HTTP/1.1 200 OK" : "HTTP/1.1 404 Not Found") + "\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " + out.length + "\r\nConnection: close\r\n\r\n").getBytes("UTF-8"));
                            os.write(out); os.flush();
                            if (answer) {
                                String js = "window.__oauthDone && window.__oauthDone(" + port + "," + JSONObject.quote(target) + ")";
                                runOnUiThread(() -> web.evaluateJavascript(js, null));
                                return;
                            }
                        } catch (java.net.SocketTimeoutException timeout) { return; }
                        catch (Exception ignored) { }
                    }
                } catch (Exception ignored) { }
            }).start();
            return port;
        }

        /**
         * Turns a complete HTML page (an invoice) into PDF bytes in the background, without showing it, and hands them
         * to the page as base64 through window.__pdfDone(id, base64, error). Used to save invoices to Google Drive.
         */
        @JavascriptInterface
        public void htmlPdf(String id, String html, String name) {
            runOnUiThread(() -> {
                WebView w = new WebView(MainActivity.this);
                offscreen.add(w);
                w.getSettings().setJavaScriptEnabled(false);
                w.setWebViewClient(new WebViewClient() {
                    boolean done = false;
                    @Override
                    public void onPageFinished(WebView view, String url) {
                        if (done) return;
                        done = true;
                        view.postDelayed(() -> {
                            File out = new File(getCacheDir(), "drive-" + safeName(id) + ".pdf");
                            PrintAttributes attrs = new PrintAttributes.Builder()
                                    .setMediaSize(PrintAttributes.MediaSize.NA_LETTER)
                                    .setResolution(new PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                                    .build();
                            boolean started = PdfMaker.make(view.createPrintDocumentAdapter(name == null ? "Invoice" : name), attrs, out, ok -> new Thread(() -> {
                                String b64 = "", err = ok ? "" : "The PDF couldn't be made on this phone.";
                                if (ok) {
                                    try (java.io.FileInputStream in = new java.io.FileInputStream(out); java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream()) {
                                        copy(in, bo); b64 = Base64.encodeToString(bo.toByteArray(), Base64.NO_WRAP);
                                    } catch (Exception e) { err = "The PDF couldn't be read."; }
                                }
                                out.delete();
                                String js = "window.__pdfDone && window.__pdfDone(" + JSONObject.quote(id) + "," + JSONObject.quote(b64) + "," + JSONObject.quote(err) + ")";
                                runOnUiThread(() -> { web.evaluateJavascript(js, null); offscreen.remove(view); view.destroy(); });
                            }).start());
                            if (!started) {
                                String js = "window.__pdfDone && window.__pdfDone(" + JSONObject.quote(id) + ",\"\",\"The PDF couldn't be made on this phone.\")";
                                web.evaluateJavascript(js, null); offscreen.remove(view); view.destroy();
                            }
                        }, 400);
                    }
                });
                w.loadDataWithBaseURL("https://appassets.androidplatform.net/", html, "text/html", "UTF-8", null);
            });
        }

        /** Opens Android's print screen for what's on screen (it includes "Save as PDF"). */
        @JavascriptInterface
        public void print(String jobName) {
            runOnUiThread(() -> printNow(jobName));
        }

        /** Old name, kept so older pages still work: a PDF to the share sheet (or email when "to" is given). */
        @JavascriptInterface
        public void sharePdf(String fileName, String to, String subject, String text) {
            sendPdf(fileName, to == null || to.isEmpty() ? "share" : "email", to, subject, text);
        }

        /**
         * Turns what's on screen into a PDF and sends it.
         * channel "email": the phone's email app, addressed to "to". channel "sms": the phone's Messages app, to the number "to".
         * channel "share": the share sheet. If the PDF can't be made here, Android's print screen opens instead ("Save as PDF").
         */
        @JavascriptInterface
        public void sendPdf(String fileName, String channel, String to, String subject, String text) {
            runOnUiThread(() -> {
                String name = fileName == null || fileName.isEmpty() ? "Invoice.pdf" : fileName;
                File out = new File(SharedFiles.dir(MainActivity.this), safeName(name.endsWith(".pdf") ? name : name + ".pdf"));
                PrintAttributes attrs = new PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.NA_LETTER)
                        .setResolution(new PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                        .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                        .build();
                boolean started = PdfMaker.make(web.createPrintDocumentAdapter(name), attrs, out, ok -> runOnUiThread(() -> {
                    if (!ok) {
                        MainActivity.this.toast("Couldn't make the PDF here. Choose Save as PDF on the next screen.");
                        printNow(name);
                    } else if ("sms-image".equals(channel)) {
                        textImages(out, to, text);
                    } else if ("sms".equals(channel)) {
                        textPdf(SharedFiles.uriFor(out), to, text);
                    } else if ("email".equals(channel)) {
                        emailPdf(SharedFiles.uriFor(out), to, subject, text);
                    } else {
                        shareUri(SharedFiles.uriFor(out), "application/pdf", null, subject, text, "Share invoice");
                    }
                }));
                if (!started) {
                    MainActivity.this.toast("Choose Save as PDF on the next screen, then share it.");
                    printNow(name);
                }
            });
        }

        /** Matches the status and navigation bars to the app's light or dark look. */
        @JavascriptInterface
        public void setBars(boolean dark, String color) {
            runOnUiThread(() -> {
                try { root.setBackgroundColor(Color.parseColor(color)); } catch (Exception ignored) {}
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController c = getWindow().getInsetsController();
                    if (c != null) {
                        int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                        c.setSystemBarsAppearance(dark ? 0 : light, light);
                    }
                } else {
                    View d = getWindow().getDecorView();
                    int f = d.getSystemUiVisibility();
                    int light = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    d.setSystemUiVisibility(dark ? (f & ~light) : (f | light));
                }
            });
        }
    }

    private String saveToDownloads(File f, String mime) {
        try (InputStream in = new FileInputStream(f)) {
            if (Build.VERSION.SDK_INT >= 29) {
                ContentResolver cr = getContentResolver();
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, f.getName());
                v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Shop Invoices");
                Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return "error:Couldn't create the file";
                try (OutputStream out = cr.openOutputStream(uri)) {
                    if (out == null) return "error:Couldn't open the file";
                    copy(in, out);
                }
                return "ok:Downloads › Shop Invoices";
            }
            File dir = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Shop Invoices");
            if (!dir.exists() && !dir.mkdirs()) return "error:Couldn't make the folder";
            try (OutputStream out = new FileOutputStream(new File(dir, f.getName()))) { copy(in, out); }
            return "ok:" + dir.getAbsolutePath();
        } catch (Exception e) {
            return "error:" + e.getMessage();
        } finally {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    /** The phone's email app (only email apps are offered), with the PDF attached and the message filled in. */
    private void emailPdf(Uri pdf, String to, String subject, String text) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("application/pdf");
        send.putExtra(Intent.EXTRA_STREAM, pdf);
        if (to != null && !to.isEmpty()) send.putExtra(Intent.EXTRA_EMAIL, new String[]{to});
        if (subject != null) send.putExtra(Intent.EXTRA_SUBJECT, subject);
        if (text != null) send.putExtra(Intent.EXTRA_TEXT, text);
        send.setClipData(ClipData.newRawUri("invoice", pdf));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setSelector(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")));
        try {
            startActivity(send);
        } catch (ActivityNotFoundException e) {
            // No email app takes attachments this way: fall back to the share sheet.
            send.setSelector(null);
            open(Intent.createChooser(send, "Send invoice"));
        }
    }

    /** The phone's own Messages app (the business number), with the PDF attached and the text filled in. */
    private void textPdf(Uri pdf, String to, String text) {
        String number = to == null ? "" : to.replaceAll("[^0-9+]", "");
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("application/pdf");
        send.putExtra(Intent.EXTRA_STREAM, pdf);
        send.putExtra("address", number);
        send.putExtra("sms_body", text == null ? "" : text);
        send.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
        send.setClipData(ClipData.newRawUri("invoice", pdf));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        String app = Telephony.Sms.getDefaultSmsPackage(this);
        if (app != null) {
            send.setPackage(app);
            try { startActivity(send); return; } catch (ActivityNotFoundException ignored) { send.setPackage(null); }
        }
        // The messaging app won't take a PDF: open it with just the text, and say how to add the PDF.
        Intent plain = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + number));
        plain.putExtra("sms_body", text == null ? "" : text);
        toast("Your Messages app can't attach PDFs, so only the text was added. Use Share PDF to send the invoice.");
        open(plain);
    }

    /**
     * Turns the invoice PDF into pictures (one per page) and opens the phone's Messages app with them attached.
     * Pictures arrive on any phone; many carriers and iPhones won't take a PDF in a text.
     */
    private void textImages(File pdf, String to, String text) {
        ArrayList<Uri> pics = new ArrayList<>();
        try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY);
             PdfRenderer r = new PdfRenderer(fd)) {
            String base = pdf.getName().replaceAll("\\.pdf$", "");
            int pages = Math.min(r.getPageCount(), 4);
            for (int i = 0; i < pages; i++) {
                try (PdfRenderer.Page p = r.openPage(i)) {
                    int w = 1275; // letter page at 150 dpi: sharp on a phone, small enough for a picture message
                    int h = Math.round(w * (float) p.getHeight() / p.getWidth());
                    Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                    new Canvas(bmp).drawColor(Color.WHITE);
                    p.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                    File img = new File(SharedFiles.dir(this), safeName(base + (pages > 1 ? " page " + (i + 1) : "") + ".jpg"));
                    try (OutputStream os = new FileOutputStream(img)) { bmp.compress(Bitmap.CompressFormat.JPEG, 82, os); }
                    bmp.recycle();
                    pics.add(SharedFiles.uriFor(img));
                }
            }
        } catch (Exception e) {
            pics.clear();
        }
        String number = to == null ? "" : to.replaceAll("[^0-9+]", "");
        if (pics.isEmpty()) {
            toast("Couldn't make a picture of the invoice, so only the text was added.");
            Intent plain = new Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:" + number));
            plain.putExtra("sms_body", text == null ? "" : text);
            open(plain);
            return;
        }
        Intent send = new Intent(pics.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
        send.setType("image/jpeg");
        if (pics.size() == 1) send.putExtra(Intent.EXTRA_STREAM, pics.get(0));
        else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, pics);
        send.putExtra("address", number);
        send.putExtra("sms_body", text == null ? "" : text);
        send.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
        ClipData clip = ClipData.newRawUri("invoice", pics.get(0));
        for (int i = 1; i < pics.size(); i++) clip.addItem(new ClipData.Item(pics.get(i)));
        send.setClipData(clip);
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        String app = Telephony.Sms.getDefaultSmsPackage(this);
        if (app != null) {
            send.setPackage(app);
            try { startActivity(send); return; } catch (ActivityNotFoundException ignored) { send.setPackage(null); }
        }
        open(Intent.createChooser(send, "Send invoice"));
    }

    private void printNow(String jobName) {
        PrintManager pm = (PrintManager) getSystemService(PRINT_SERVICE);
        if (pm == null) { toast("Printing isn't available on this phone."); return; }
        String job = jobName == null || jobName.isEmpty() ? "Invoice" : jobName;
        pm.print(job, web.createPrintDocumentAdapter(job),
                new PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.NA_LETTER).build());
    }

    private void shareUri(Uri uri, String mime, String to, String subject, String text, String title) {
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        if (to != null && !to.isEmpty()) send.putExtra(Intent.EXTRA_EMAIL, new String[]{to});
        if (subject != null && !subject.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, subject);
        if (text != null && !text.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text);
        send.setClipData(ClipData.newRawUri(subject == null ? "file" : subject, uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        open(Intent.createChooser(send, title));
    }
}

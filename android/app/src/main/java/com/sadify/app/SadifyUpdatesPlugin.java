package com.sadify.app;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name = "SadifyUpdates")
public class SadifyUpdatesPlugin extends Plugin {
    private static final long MAX_BYTES = 16L * 1024 * 1024;
    private static final long DAY_MS = 24L * 60 * 60 * 1000;
    private final AtomicBoolean running = new AtomicBoolean();
    private volatile boolean cancelled;
    private volatile HttpsURLConnection connection;

    private File target() {
        return new File(new File(getContext().getCacheDir(), "release-apks"), "sadify-update.apk");
    }

    private static long code(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    private int signingFlags() {
        return Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
    }

    private byte[] signer(PackageInfo info) throws Exception {
        android.content.pm.Signature[] signatures = Build.VERSION.SDK_INT >= 28
            ? (info.signingInfo == null ? null : info.signingInfo.getApkContentsSigners()) : info.signatures;
        if (signatures == null || signatures.length != 1) throw new IOException("Expected exactly one APK signer.");
        return MessageDigest.getInstance("SHA-256").digest(signatures[0].toByteArray());
    }

    private PackageInfo installed() throws Exception {
        return getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), signingFlags());
    }

    private void verifyArchive(File file, long expectedCode, String expectedName) throws Exception {
        PackageInfo current = installed();
        PackageInfo archive = getContext().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), signingFlags());
        if (archive == null || !current.packageName.equals(archive.packageName)) throw new IOException("APK application ID is invalid.");
        if (code(archive) != expectedCode || expectedCode <= code(current) || !expectedName.equals(archive.versionName)) {
            throw new IOException("APK version is invalid or is not a newer version.");
        }
        if (archive.applicationInfo == null || archive.applicationInfo.minSdkVersion > Build.VERSION.SDK_INT) {
            throw new IOException("This release requires a newer version of Android.");
        }
        if (!MessageDigest.isEqual(signer(current), signer(archive))) throw new IOException("APK signing certificate does not match SADify.");
    }

    private void removeTemporary() {
        File file = target();
        file.delete();
        new File(file.getParentFile(), "sadify-update.part").delete();
    }

    @Override public void load() {
        File file = target();
        new File(file.getParentFile(), "sadify-update.part").delete();
        if (!file.exists()) return;
        try {
            PackageInfo archive = getContext().getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(), 0);
            if (archive == null || code(archive) <= code(installed()) || System.currentTimeMillis() - file.lastModified() > DAY_MS) {
                removeTemporary();
            }
        } catch (Exception error) { removeTemporary(); }
    }

    @PluginMethod public void installedVersion(PluginCall call) {
        try {
            PackageInfo info = installed();
            call.resolve(new JSObject().put("versionCode",code(info)).put("versionName",info.versionName).put("sdk",Build.VERSION.SDK_INT));
        } catch (Exception error) { call.reject("Installed SADify version is unavailable."); }
    }

    static Long readPositiveWholeLong(Object raw) {
        if (raw == null || raw == org.json.JSONObject.NULL) return null;
        if (raw instanceof Long) {
            long val = (Long) raw;
            return val >= 1L ? val : null;
        }
        if (raw instanceof Integer) {
            long val = ((Integer) raw).longValue();
            return val >= 1L ? val : null;
        }
        if (raw instanceof Number) {
            double val = ((Number) raw).doubleValue();
            if (!Double.isFinite(val) || Math.floor(val) != val || val < 1.0 || val > Long.MAX_VALUE) {
                return null;
            }
            return (long) val;
        }
        return null;
    }

    private static Long readLong(PluginCall call, String name) {
        JSObject data = call.getData();
        return data == null ? null : readPositiveWholeLong(data.opt(name));
    }

    static String normalizeSha256(String hash) {
        return hash == null ? "" : hash.trim().toLowerCase(Locale.ROOT);
    }

    static boolean isValidReleaseMetadata(Long size, Long expectedCode, String expectedName, String normalizedHash) {
        return size != null && size >= 1 && size <= MAX_BYTES
            && expectedCode != null && expectedCode >= 1
            && expectedName != null && expectedName.matches("\\d{1,12}\\.\\d{1,12}\\.\\d{1,12}")
            && normalizedHash != null && normalizedHash.matches("[a-f0-9]{64}");
    }

    static boolean isValidAuthorizedUrl(String rawUrl) {
        try {
            URL url = new URL(rawUrl == null ? "" : rawUrl);
            return "https".equals(url.getProtocol())
                && url.getUserInfo() == null
                && url.getPort() == -1
                && url.getHost().matches("(?:[a-z0-9-]+\\.)?[a-f0-9]{32}\\.r2\\.cloudflarestorage\\.com")
                && url.getPath().matches("/(?:[a-zA-Z0-9._-]+/)?releases/[a-f0-9-]{36}\\.apk");
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod public void download(PluginCall call) {
        Long size = readLong(call, "size");
        Long expectedCode = readLong(call, "versionCode");
        String expectedName = call.getString("versionName", "");
        String hash = normalizeSha256(call.getString("sha256", ""));
        String rawUrl = call.getString("url", "");
        URL url;
        try {
            if (!isValidAuthorizedUrl(rawUrl)) throw new IOException();
            url = new URL(rawUrl);
        } catch (Exception error) { call.reject("Invalid authorized APK download address."); return; }
        if (!isValidReleaseMetadata(size, expectedCode, expectedName, hash)) {
            call.reject("Invalid release metadata."); return;
        }
        if (!running.compareAndSet(false,true)) { call.reject("A release download is already running."); return; }
        cancelled = false;
        new Thread(() -> transfer(call,url,size,expectedCode,expectedName,hash), "sadify-apk-download").start();
    }

    private void transfer(PluginCall call, URL url, long size, long expectedCode, String expectedName, String hash) {
        File file = target();
        File part = new File(file.getParentFile(),"sadify-update.part");
        String failure = "The download was interrupted. Try again.";
        boolean complete = false;
        try {
            removeTemporary();
            if (expectedCode <= code(installed())) {
                failure="This release does not update the installed version."; throw new IOException();
            }
            File dir = file.getParentFile();
            if ((!dir.isDirectory() && !dir.mkdirs()) || dir.getUsableSpace() < size + 16 * 1024 * 1024) {
                failure="Not enough free storage for this update."; throw new IOException();
            }
            connection=(HttpsURLConnection) url.openConnection();
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(20000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept-Encoding","identity");
            if (cancelled) throw new IOException();
            int status=connection.getResponseCode();
            if (status != 200) {
                failure = (status == 401 || status == 403) ? "Download authorization expired. Retry for a fresh link." : "APK download failed (HTTP "+status+").";
                throw new IOException();
            }
            long remoteSize = connection.getContentLengthLong();
            if (remoteSize >= 0 && remoteSize != size) { failure="APK size did not match the release."; throw new IOException(); }
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            long received=0, started=android.os.SystemClock.elapsedRealtime(), last=started;
            byte[] chunk=new byte[65536];
            try (InputStream in=connection.getInputStream(); FileOutputStream out=new FileOutputStream(part)) {
                int count;
                while (!cancelled && (count=in.read(chunk))!=-1) {
                    received+=count;
                    if (received>size) { failure="APK size did not match the release."; throw new IOException(); }
                    out.write(chunk,0,count);
                    digest.update(chunk,0,count);
                    long now=android.os.SystemClock.elapsedRealtime();
                    if (now-last>=250 || received==size) {
                        last=now;
                        notifyListeners("progress",new JSObject().put("received",received).put("total",size)
                            .put("bytesPerSecond",received*1000/Math.max(1,now-started)));
                    }
                }
            }
            if (cancelled) throw new IOException();
            if (received!=size || !Arrays.equals(digest.digest(), decodeHex(hash))) {
                failure="APK checksum verification failed."; throw new IOException();
            }
            if (!part.renameTo(file)) { failure="Cannot save the verified APK."; throw new IOException(); }
            try { verifyArchive(file,expectedCode,expectedName); }
            catch (IOException error) { failure=error.getMessage(); throw error; }
            if (cancelled) throw new IOException();
            complete=true;
        } catch (Exception error) {
            if (cancelled) failure="Download cancelled.";
        } finally {
            HttpsURLConnection active=connection;
            if (active!=null) active.disconnect();
            connection=null;
            if (!complete) removeTemporary();
            running.set(false);
        }
        if (complete) call.resolve(); else call.reject(failure);
    }

    private static byte[] decodeHex(String value) {
        byte[] result=new byte[value.length()/2];
        for(int i=0;i<result.length;i++) result[i]=(byte)Integer.parseInt(value.substring(i*2,i*2+2),16);
        return result;
    }

    @PluginMethod public void cancel(PluginCall call) {
        cancelled=true;
        HttpsURLConnection active=connection;
        if (active!=null) active.disconnect();
        if (!running.get()) removeTemporary();
        call.resolve();
    }

    @PluginMethod public void install(PluginCall call) {
        Long code=readLong(call,"versionCode");
        String name=call.getString("versionName","");
        File file=target();
        if (code==null || running.get() || !file.isFile()) { call.reject("Download and verify the update first."); return; }
        try { verifyArchive(file,code,name); }
        catch (Exception error) { removeTemporary(); call.reject("The verified update is no longer installable."); return; }
        getActivity().runOnUiThread(() -> {
            try {
                if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                    Intent settings=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:"+getContext().getPackageName()));
                    getActivity().startActivity(settings);
                    call.resolve(new JSObject().put("permissionRequired",true));
                    return;
                }
                Uri uri=FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".updates",file);
                Intent intent=new Intent(Intent.ACTION_INSTALL_PACKAGE).setData(uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION).putExtra(Intent.EXTRA_RETURN_RESULT,true);
                startActivityForResult(call,intent,"installerFinished");
            } catch (Exception error) { call.reject("Android could not open its package installer."); }
        });
    }

    @ActivityCallback private void installerFinished(PluginCall call, ActivityResult result) {
        removeTemporary();
        if (call != null) call.resolve(new JSObject().put("cancelled",result.getResultCode() != Activity.RESULT_OK));
    }
}

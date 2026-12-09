import java.io.Console;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;

class SignReleaseProof {
    private static final String CERT = "e95449d2870418a2561e37bbc8f4b5012f25788a0a208238327b7c72402cebd9";

    public static void main(String[] args) throws Exception {
        boolean useStdin = args.length == 8 && "--password-stdin".equals(args[7]);
        if ((args.length != 7 && !useStdin) || !args[3].matches("[0-9]{1,12}\\.[0-9]{1,12}\\.[0-9]{1,12}")) {
            throw new IllegalArgumentException("Use the verified PowerShell release proof command.");
        }
        Path apk = Path.of(args[0]);
        Path keyFile = Path.of(args[1]);
        Path output = Path.of(args[2]);
        int code = Integer.parseInt(args[4]);
        int sdk = Integer.parseInt(args[5]);
        long size = Files.size(apk);
        if (size < 1 || size > 16L * 1024 * 1024 || code < 1 || sdk < 26) throw new IllegalArgumentException("Invalid release metadata.");
        String sha = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(apk)));
        if (!sha.equalsIgnoreCase(args[6])) throw new IllegalArgumentException("APK changed after verification.");

        char[] password = readPassword(useStdin);
        if (password == null) throw new IllegalStateException("Signing cancelled.");
        try {
            KeyStore store = KeyStore.getInstance("PKCS12");
            try (InputStream in = Files.newInputStream(keyFile)) { store.load(in,password); }
            String actual = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(store.getCertificate("sadify-release").getEncoded()));
            if (!CERT.equals(actual)) throw new IllegalStateException("Keystore certificate does not match the current SADify release.");
            Signature signer = Signature.getInstance("SHA256withRSA");
            signer.initSign((PrivateKey) store.getKey("sadify-release",password));
            String proof = String.join("\n","SADIFY-APK-1","com.sadify.app",args[3],args[4],args[5],String.valueOf(size),sha);
            signer.update(proof.getBytes(StandardCharsets.UTF_8));
            String signature = Base64.getEncoder().encodeToString(signer.sign());
            String json = "{\"versionName\":\"" + args[3] + "\",\"versionCode\":" + code + ",\"minSdk\":" + sdk +
                ",\"sha256\":\"" + sha + "\",\"signature\":\"" + signature + "\"}\n";
            Files.writeString(output,json,StandardOpenOption.CREATE_NEW,StandardOpenOption.WRITE);
        } finally { Arrays.fill(password,'\0'); }
    }

    private static char[] readPassword(boolean useStdin) throws Exception {
        if (!useStdin) {
            Console console = System.console();
            if (console == null) throw new IllegalStateException("Run the private PowerShell proof helper.");
            return console.readPassword("Existing SADify keystore password: ");
        }
        char[] buffer = new char[4096];
        try {
            InputStreamReader reader = new InputStreamReader(System.in, StandardCharsets.UTF_8);
            int count = 0;
            int character;
            while ((character = reader.read()) != -1 && character != '\n' && character != '\r') {
                if (count == buffer.length) throw new IllegalArgumentException("Keystore password exceeds supported length.");
                buffer[count++] = (char) character;
            }
            return count == 0 ? null : Arrays.copyOf(buffer,count);
        } finally { Arrays.fill(buffer,'\0'); }
    }
}

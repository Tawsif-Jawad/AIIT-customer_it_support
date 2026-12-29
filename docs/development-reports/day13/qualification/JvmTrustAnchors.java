import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/** Read-only inventory of the default JSSE trust anchors. No TLS connections are made. */
public final class JvmTrustAnchors {
    public static void main(String[] args) throws Exception {
        if (args.length != 1) {
            throw new IllegalArgumentException("A reviewed certificate fingerprint manifest is required");
        }

        Set<String> expected = new HashSet<>();
        for (String line : Files.readAllLines(Path.of(args[0]))) {
            String value = line.strip().toUpperCase(Locale.ROOT);
            if (value.isEmpty() || value.startsWith("#")) {
                continue;
            }
            if (!value.matches("[0-9A-F]{64}") || !expected.add(value)) {
                throw new IllegalArgumentException("Invalid or repeated SHA-256 fingerprint");
            }
        }
        if (expected.isEmpty()) {
            throw new IllegalArgumentException("No reviewed fingerprints supplied");
        }

        TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        factory.init((KeyStore) null);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        HexFormat hex = HexFormat.of().withUpperCase();
        Set<String> anchors = new HashSet<>();
        for (var manager : factory.getTrustManagers()) {
            if (manager instanceof X509TrustManager x509) {
                for (X509Certificate cert : x509.getAcceptedIssuers()) {
                    anchors.add(hex.formatHex(digest.digest(cert.getEncoded())));
                }
            }
        }
        if (anchors.isEmpty()) {
            throw new IllegalStateException("Default JSSE trust-anchor set is empty");
        }
        System.out.printf("runtime=%s trustAnchors=%d reviewedFingerprints=%d%n",
                Runtime.version(), anchors.size(), expected.size());
        expected.retainAll(anchors);
        if (!expected.isEmpty()) {
            expected.stream().sorted().forEach(fingerprint -> System.out.println("TRUSTED_AFFECTED_ANCHOR " + fingerprint));
            System.exit(1);
        }
        System.out.println("REVIEWED_FINGERPRINTS_ABSENT_FROM_DEFAULT_JSSE_ANCHORS");
    }
}

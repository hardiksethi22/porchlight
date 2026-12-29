package io.github.hardiksethi22.porchlight

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerConfigTest {

    @Test
    fun normalizesValidUrlsWithSensibleDefaultSchemes() {
        assertEquals(
            "https://server.tailnet.ts.net:13003",
            ServerConfig.normalizeServerUrl("https://server.tailnet.ts.net:13003///").getOrThrow(),
        )
        assertEquals(
            "https://server.tailnet.ts.net",
            ServerConfig.normalizeServerUrl("server.tailnet.ts.net:443").getOrThrow(),
        )
        assertEquals(
            "http://100.64.0.10:3000",
            ServerConfig.normalizeServerUrl("100.64.0.10:3000").getOrThrow(),
        )
        assertEquals(
            "http://localhost:3000",
            ServerConfig.normalizeServerUrl("localhost:3000/").getOrThrow(),
        )
        assertEquals(
            "http://[::1]:3000",
            ServerConfig.normalizeServerUrl("[::1]:3000/").getOrThrow(),
        )
        assertEquals(
            "http://192.168.1.50",
            ServerConfig.normalizeServerUrl("http://192.168.1.50:80/").getOrThrow(),
        )
    }

    @Test
    fun rejectsUnsafeOrInvalidUrls() {
        val badInputs = listOf(
            "",
            "   ",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "ftp://example.com",
            "https://user:pass@example.com:3000",
            "https://example.com:99999",
            "https://bad host.example.com",
            "https://example.com/\r\ninjected",
            "http://",
        )
        for (input in badInputs) {
            assertTrue("Expected rejection for: $input", ServerConfig.normalizeServerUrl(input).isFailure)
        }
    }

    @Test
    fun enforcesExactOriginAndExternalSchemes() {
        assertTrue(ServerConfig.isSameOrigin("https://dash.ts.net:443/api/health", "https://dash.ts.net"))
        assertTrue(ServerConfig.isSameOrigin("http://100.64.0.10:3000/#tailmesh", "http://100.64.0.10:3000"))
        assertFalse(ServerConfig.isSameOrigin("https://dash.ts.net:8443/", "https://dash.ts.net"))
        assertFalse(ServerConfig.isSameOrigin("http://dash.ts.net/", "https://dash.ts.net"))
        assertFalse(ServerConfig.isSameOrigin("https://evil.example/", "https://dash.ts.net"))

        assertTrue(ServerConfig.isAllowedExternalUrl("https://github.com/hardiksethi22/porchlight"))
        assertTrue(ServerConfig.isAllowedExternalUrl("http://100.64.0.10:8096"))
        assertFalse(ServerConfig.isAllowedExternalUrl("javascript:alert(1)"))
        assertFalse(ServerConfig.isAllowedExternalUrl("intent://foo#Intent;end"))
        assertFalse(ServerConfig.isAllowedExternalUrl("file:///sdcard/secret"))

        assertTrue(ServerConfig.isTrustedDemoUrl(ServerConfig.DEMO_URL))
        assertFalse(ServerConfig.isTrustedDemoUrl("https://evil.example/demo/index.html"))
    }

    @Test
    fun deduplicatesCapsAndRemovesRecentServers() {
        val updated = ServerConfig.updateRecentServers(
            listOf("https://a.ts.net", "https://b.ts.net", "https://c.ts.net", "https://d.ts.net", "https://e.ts.net"),
            "https://c.ts.net",
        )
        assertEquals(
            listOf("https://c.ts.net", "https://a.ts.net", "https://b.ts.net", "https://d.ts.net", "https://e.ts.net"),
            updated,
        )

        val capped = ServerConfig.updateRecentServers(updated, "https://f.ts.net")
        assertEquals(5, capped.size)
        assertEquals("https://f.ts.net", capped.first())

        val removed = ServerConfig.removeRecentServer(updated, "https://b.ts.net")
        assertEquals(
            listOf("https://c.ts.net", "https://a.ts.net", "https://d.ts.net", "https://e.ts.net"),
            removed,
        )
        assertEquals(removed, ServerConfig.removeRecentServer(removed, "https://missing.ts.net"))
        assertTrue(ServerConfig.removeRecentServer(listOf("https://only.ts.net"), "https://only.ts.net").isEmpty())
    }

    @Test
    fun appliesQuickUrlHelperChipsSafely() {
        assertEquals("https://", ServerConfig.applyUrlHelper("", "https://"))
        assertEquals("http://nas:3000", ServerConfig.applyUrlHelper("nas:3000", "http://"))
        assertEquals("https://nas:3000", ServerConfig.applyUrlHelper("http://nas:3000", "https://"))
        assertEquals("http://nas.ts.net", ServerConfig.applyUrlHelper("https://nas.ts.net", "http://"))

        assertEquals("nas.ts.net", ServerConfig.applyUrlHelper("nas", ".ts.net"))
        assertEquals("https://nas.ts.net:3000/app", ServerConfig.applyUrlHelper("https://nas:3000/app", ".ts.net"))
        assertEquals("https://nas.ts.net:3000", ServerConfig.applyUrlHelper("https://nas.ts.net:3000", ".ts.net"))
        assertEquals("", ServerConfig.applyUrlHelper("", ".ts.net"))
        assertEquals("https://", ServerConfig.applyUrlHelper("https://", ".ts.net"))
        assertEquals("[::1]:3000", ServerConfig.applyUrlHelper("[::1]:3000", ".ts.net"))
    }

    @Test
    fun formatsDisplayHostAndSchemeLabels() {
        assertEquals("server.tailnet.ts.net:13003", ServerConfig.formatDisplayHost("https://server.tailnet.ts.net:13003/"))
        assertEquals("100.64.0.10:3000/ui", ServerConfig.formatDisplayHost("http://100.64.0.10:3000/ui/"))
        assertEquals("HTTPS", ServerConfig.schemeLabel("https://server.tailnet.ts.net"))
        assertEquals("HTTP", ServerConfig.schemeLabel("http://100.64.0.10:3000"))
        assertEquals("URL", ServerConfig.schemeLabel("server.tailnet.ts.net"))
    }

    @Test
    fun classifiesConnectionAndTlsErrorHints() {
        assertTrue(ServerConfig.classifyErrorHint(isSslError = true).contains("TLS"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -11, description = "net::ERR_SSL_PROTOCOL_ERROR").contains("TLS"))
        assertTrue(ServerConfig.classifyErrorHint(description = "net::ERR_INTERNET_DISCONNECTED").contains("offline"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -2, description = "net::ERR_NAME_NOT_RESOLVED").contains("hostname"))
        assertTrue(ServerConfig.classifyErrorHint(description = "net::ERR_CONNECTION_REFUSED").contains("refused"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -8, description = "net::ERR_CONNECTION_TIMED_OUT").contains("timed out"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -6, description = "net::ERR_ADDRESS_UNREACHABLE").contains("network"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -12, description = "net::ERR_INVALID_URL").contains("malformed"))
        assertTrue(ServerConfig.classifyErrorHint(errorCode = -1, description = "mystery failure").contains("Tailscale"))
    }
}

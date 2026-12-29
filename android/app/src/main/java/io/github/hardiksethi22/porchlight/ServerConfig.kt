package io.github.hardiksethi22.porchlight

import java.net.URI
import java.net.URISyntaxException

/**
 * Pure-Kotlin URL validation & origin checks for the Porchlight Android wrapper.
 * Kept free of Android framework dependencies so it runs directly under JUnit on JVM.
 */
object ServerConfig {
    const val DEMO_DOMAIN = "appassets.androidplatform.net"
    const val DEMO_URL = "https://$DEMO_DOMAIN/demo/index.html?demo=1"
    const val MAX_RECENT_SERVERS = 5

    private val IPV4_REGEX = Regex("^(\\d{1,3}\\.){3}\\d{1,3}(:\\d{1,5})?(/.*)?$")
    private val IPV6_BRACKET_REGEX = Regex("^\\[[0-9a-fA-F:]+](:\\d{1,5})?(/.*)?$")
    private val CONTROL_CHAR_REGEX = Regex("[\\u0000-\\u001F\\u007F\\s]")

    /**
     * Validates and normalizes a user-entered Porchlight server URL.
     * - Defaults bare IPv4/IPv6/localhost/explicit-port hosts to `http://` (typical Tailscale/LAN).
     * - Defaults bare DNS hostnames (e.g. `server.tailnet.ts.net`) to `https://`.
     * - Rejects non-HTTP(S) schemes, embedded credentials, whitespace, and control chars.
     */
    fun normalizeServerUrl(raw: String): Result<String> {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) {
            return Result.failure(IllegalArgumentException("Enter your Porchlight server URL."))
        }
        if (CONTROL_CHAR_REGEX.containsMatchIn(trimmed)) {
            return Result.failure(IllegalArgumentException("Server URL cannot contain spaces or control characters."))
        }

        val withScheme = if (trimmed.contains("://")) {
            trimmed
        } else if (
            trimmed.startsWith("localhost", ignoreCase = true) ||
            IPV4_REGEX.matches(trimmed) ||
            IPV6_BRACKET_REGEX.matches(trimmed)
        ) {
            "http://$trimmed"
        } else {
            "https://$trimmed"
        }

        val uri = try {
            URI(withScheme)
        } catch (_: URISyntaxException) {
            return Result.failure(IllegalArgumentException("Enter a valid URL such as https://server.tailnet.ts.net:3000."))
        }

        val scheme = uri.scheme?.lowercase() ?: ""
        if (scheme != "http" && scheme != "https") {
            return Result.failure(IllegalArgumentException("Only http:// and https:// URLs are supported."))
        }
        if (!uri.rawUserInfo.isNullOrEmpty()) {
            return Result.failure(IllegalArgumentException("Embedded URL credentials are not allowed."))
        }
        val host = uri.host
        if (host.isNullOrBlank()) {
            return Result.failure(IllegalArgumentException("Server URL must include a valid hostname or IP address."))
        }
        if (uri.port != -1 && (uri.port < 1 || uri.port > 65535)) {
            return Result.failure(IllegalArgumentException("Port must be between 1 and 65535."))
        }

        val normalizedPath = stripTrailingSlashes(uri.rawPath ?: "")
        val portPart = when {
            uri.port == -1 -> ""
            scheme == "http" && uri.port == 80 -> ""
            scheme == "https" && uri.port == 443 -> ""
            else -> ":${uri.port}"
        }
        val normalizedHost = if (host.contains(':') && !host.startsWith('[')) "[$host]" else host.lowercase()
        return Result.success("$scheme://$normalizedHost$portPart$normalizedPath")
    }

    fun isSameOrigin(targetUrl: String, serverUrl: String): Boolean {
        val target = parseOrigin(targetUrl) ?: return false
        val server = parseOrigin(serverUrl) ?: return false
        return target == server
    }

    fun isAllowedExternalUrl(url: String): Boolean {
        val uri = try {
            URI(url.trim())
        } catch (_: Exception) {
            return false
        }
        val scheme = uri.scheme?.lowercase() ?: return false
        return (scheme == "http" || scheme == "https") && !uri.host.isNullOrBlank()
    }

    fun isTrustedDemoUrl(url: String): Boolean {
        val origin = parseOrigin(url) ?: return false
        return origin.first == "https" && origin.second == DEMO_DOMAIN && origin.third == 443
    }

    fun updateRecentServers(current: List<String>, added: String): List<String> {
        return (listOf(added) + current.filterNot { it == added }).take(MAX_RECENT_SERVERS)
    }

    private fun parseOrigin(rawUrl: String): Triple<String, String, Int>? {
        val uri = try {
            URI(rawUrl.trim())
        } catch (_: Exception) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "http" && scheme != "https") return null
        val host = uri.host?.lowercase()?.removePrefix("[")?.removeSuffix("]") ?: return null
        if (host.isEmpty()) return null
        val port = when {
            uri.port != -1 -> uri.port
            scheme == "https" -> 443
            else -> 80
        }
        return Triple(scheme, host, port)
    }

    private fun stripTrailingSlashes(path: String): String {
        var end = path.length
        while (end > 0 && path[end - 1] == '/') end--
        return if (end == path.length) path else path.substring(0, end)
    }
}

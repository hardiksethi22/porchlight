package io.github.hardiksethi22.porchlight

import java.net.URI
import java.net.URISyntaxException

/**
 * Pure-Kotlin URL validation, origin checks, and error classification for the Porchlight Android wrapper.
 * Kept free of Android framework dependencies so it runs directly under JUnit on JVM.
 */
object ServerConfig {
    const val DEMO_DOMAIN = "appassets.androidplatform.net"
    const val DEMO_URL = "https://$DEMO_DOMAIN/demo/index.html?demo=1"
    const val MAX_RECENT_SERVERS = 5

    private val IPV4_REGEX = Regex("^(\\d{1,3}\\.){3}\\d{1,3}(:\\d{1,5})?(/.*)?$")
    private val IPV6_BRACKET_REGEX = Regex("^\\[[0-9a-fA-F:]+](:\\d{1,5})?(/.*)?$")
    private val CONTROL_CHAR_REGEX = Regex("[\\u0000-\\u001F\\u007F\\s]")
    private val SCHEME_PREFIX_REGEX = Regex("^https?://", RegexOption.IGNORE_CASE)
    private val HOST_SPLIT_REGEX = Regex("^((?:https?://)?)([^:/?#]+)(.*)$", RegexOption.IGNORE_CASE)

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

    /**
     * Applies a quick helper chip (`https://`, `http://`, or `.ts.net`) to the current URL input.
     */
    fun applyUrlHelper(current: String, helper: String): String {
        val trimmed = current.trim()
        return when (helper) {
            "https://", "http://" -> {
                if (trimmed.isEmpty()) {
                    helper
                } else if (SCHEME_PREFIX_REGEX.containsMatchIn(trimmed)) {
                    SCHEME_PREFIX_REGEX.replaceFirst(trimmed, helper)
                } else {
                    "$helper$trimmed"
                }
            }
            ".ts.net" -> {
                if (trimmed.isEmpty() || SCHEME_PREFIX_REGEX.matches(trimmed)) {
                    return trimmed
                }
                val match = HOST_SPLIT_REGEX.matchEntire(trimmed) ?: return trimmed
                val scheme = match.groupValues[1]
                val host = match.groupValues[2]
                val suffix = match.groupValues[3]
                if (host.startsWith('[') || host.endsWith(".ts.net", ignoreCase = true)) {
                    trimmed
                } else {
                    "$scheme$host.ts.net$suffix"
                }
            }
            else -> trimmed
        }
    }

    /**
     * Formats a normalized URL without its scheme for compact display in recent server rows.
     */
    fun formatDisplayHost(url: String): String {
        val trimmed = url.trim()
        return SCHEME_PREFIX_REGEX.replaceFirst(trimmed, "").trimEnd('/').ifEmpty { trimmed }
    }

    /**
     * Returns an uppercase scheme badge label (`HTTPS` or `HTTP`) for a URL.
     */
    fun schemeLabel(url: String): String {
        val trimmed = url.trim().lowercase()
        return when {
            trimmed.startsWith("https://") -> "HTTPS"
            trimmed.startsWith("http://") -> "HTTP"
            else -> "URL"
        }
    }

    /**
     * Returns a clear, actionable recovery hint for connection and TLS failures.
     * Matches Android `WebViewClient.ERROR_*` integer codes without importing Android classes.
     */
    fun classifyErrorHint(
        errorCode: Int? = null,
        description: String? = null,
        isSslError: Boolean = false,
    ): String {
        val desc = description?.lowercase().orEmpty()
        return when {
            isSslError ||
                errorCode == -11 ||
                desc.contains("err_ssl") ||
                desc.contains("err_cert") ||
                desc.contains("certificate") ||
                desc.contains("ssl") ||
                desc.contains("handshake") -> {
                "TLS verification failed. Porchlight requires a valid certificate for HTTPS — enable Tailscale Serve or use http:// inside your private tailnet."
            }
            desc.contains("err_internet_disconnected") ||
                desc.contains("err_network_changed") ||
                desc.contains("offline") ||
                desc.contains("disconnected") -> {
                "Your device looks offline. Reconnect to Wi-Fi, mobile data, or Tailscale, then retry."
            }
            errorCode == -2 ||
                desc.contains("err_name_not_resolved") ||
                desc.contains("dns") -> {
                "Could not resolve this hostname. Verify the address and make sure Tailscale is connected for .ts.net hosts."
            }
            desc.contains("err_connection_refused") ||
                desc.contains("refused") -> {
                "The host responded, but refused the connection. Confirm Porchlight is running and double-check the port."
            }
            errorCode == -8 ||
                desc.contains("err_connection_timed_out") ||
                desc.contains("err_timed_out") ||
                desc.contains("timed out") ||
                desc.contains("timeout") -> {
                "The connection timed out. Check that Tailscale is active, the server is awake, and no firewall blocks this port."
            }
            errorCode == -6 ||
                desc.contains("err_address_unreachable") ||
                desc.contains("unreachable") ||
                desc.contains("err_connection_reset") ||
                desc.contains("err_connection_aborted") -> {
                "Could not reach the server on this network. Make sure Tailscale is on or join the same local network."
            }
            errorCode == -12 || desc.contains("err_invalid_url") -> {
                "This server URL appears malformed. Switch servers and check the address format."
            }
            else -> {
                "Check that your server is running and reachable over Tailscale, LAN, or HTTPS."
            }
        }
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

    fun removeRecentServer(current: List<String>, target: String): List<String> {
        return current.filterNot { it == target }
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

package app.farabi.web

object WebViewVersion {
    /** What Tailwind CSS 4 needs, and with it Farabi's web interface. */
    const val MINIMUM = 111

    private val CHROMIUM = Regex("\\bChrome/(\\d{1,4})\\.")

    fun chromiumMajor(userAgent: String?): Int? =
        CHROMIUM.find(userAgent.orEmpty())?.groupValues?.get(1)?.toInt()

    fun isOutdated(userAgent: String?): Boolean = chromiumMajor(userAgent)?.let { it < MINIMUM } ?: false
}

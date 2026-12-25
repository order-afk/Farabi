package app.farabi.net

import java.util.Locale

object SchoolCode {
    /** Same rule as the server's `create-school-admin` command. */
    private val VALID = Regex("^[A-Z0-9][A-Z0-9-]{1,63}$")

    /** The code as the server spells it, or null when it cannot be a school code. */
    fun normalize(raw: String): String? =
        raw.trim().replace('İ', 'I').replace('ı', 'I').uppercase(Locale.ROOT).takeIf(VALID::matches)
}

package app.farabi.net

import app.farabi.net.SetupQrParser.Result
import org.junit.Assert.assertEquals
import org.junit.Test

class SetupQrParserTest {
    @Test
    fun `reads a server address`() {
        assertEquals(
            Result.Server(ServerUrl("https", "192.168.1.50", 8443), schoolCode = null),
            SetupQrParser.parse(" https://192.168.1.50:8443/\n"),
        )
    }

    @Test
    fun `reads server and school from a printed shelf sticker`() {
        assertEquals(
            Result.Server(ServerUrl("http", "192.168.1.50", 8080), schoolCode = "DZC-FARABI-AL"),
            SetupQrParser.parse("http://192.168.1.50:8080/?kiosk=DZC-FARABI-AL&shelf=A1"),
        )
    }

    @Test
    fun `reads the school code from a sticker without an address`() {
        assertEquals(Result.SchoolOnly("DZC-FARABI-AL"), SetupQrParser.parse("FARABI-SHELF:DZC-FARABI-AL:B2"))
    }

    @Test
    fun `explains why a sticker printed on the server itself cannot be used`() {
        assertEquals(
            Result.BadAddress(ServerUrl.Problem.LOOPBACK),
            SetupQrParser.parse("http://127.0.0.1:8080/?kiosk=DZC-FARABI-AL&shelf=A1"),
        )
    }

    @Test
    fun `refuses codes that are no setup code`() {
        listOf(
            "",
            "9789750719387",
            "FARABI-SHELF:B2",
            "frb_card_9f8a7b6c",
            "WIFI:T:WPA;S:okul;P:gizli;;",
            "192.168.1.50:8080",
            "FRB-2026-000142",
        ).forEach { assertEquals(it, Result.NotASetupCode, SetupQrParser.parse(it)) }
    }
}

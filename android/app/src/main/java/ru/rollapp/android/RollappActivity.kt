package ru.rollapp.android

import androidx.compose.runtime.LaunchedEffect
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import org.json.JSONObject
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModelProvider

class RollappActivity : ComponentActivity() {
    private var sharedInput by mutableStateOf<ShareInput?>(null)
    private var shareSequence = 0
    private lateinit var session: AndroidSession

    private var foreground by mutableStateOf(false)

    override fun onResume() {
        super.onResume()
        foreground = true
    }

    override fun onPause() {
        foreground = false
        super.onPause()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        session = ViewModelProvider(this)[AndroidSession::class.java]
        enableEdgeToEdge()
        if (savedInstanceState == null) acceptIntent(intent)
        setContent {
            val active = (session.state as? LoginState.Open)?.credential
            if (foreground && active != null) {
                LaunchedEffect(active) {
                    while (isActive) {
                        try {
                            requestNativeJson("/api/presence", active.cookie, active.user.id, JSONObject())
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            // Presence is optional. Retry on the next foreground tick.
                        }
                        delay(15_000)
                    }
                }
            }
            RollappTheme {
                RollappApp(
                    sharedInput = sharedInput,
                    onShareConsumed = { sharedInput = null },
                    session = session.state,
                    startLogin = { session.startLogin { url -> startActivity(Intent(Intent.ACTION_VIEW, url)) } },
                    retrySession = session::restore,
                    signOut = session::signOut,
                    share = { url ->
                        val send = Intent(Intent.ACTION_SEND)
                            .setType("text/plain")
                            .putExtra(Intent.EXTRA_TEXT, url)
                        startActivity(Intent.createChooser(send, getString(R.string.share_title)))
                    },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        acceptIntent(intent)
    }

    private fun acceptIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_VIEW) {
            intent.data?.let(session::finish)
            return
        }
        if (intent?.action != Intent.ACTION_SEND || intent.type != "text/plain") return
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.take(2048)?.toString().orEmpty()
        sharedInput = ShareInput(++shareSequence, text)
    }
}

internal data class ShareInput(val sequence: Int, val text: String)

package pl.privatecloud.android.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Folder
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.work.WorkInfo
import pl.privatecloud.android.data.LastSyncSummary
import pl.privatecloud.android.data.SyncJobDto
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun SyncScreen(
    folderLabel: String?,
    periodicEnabled: Boolean,
    wifiOnly: Boolean,
    intervalMinutes: Long,
    trackedFilesCount: Int,
    manualWorkState: WorkInfo.State?,
    periodicWorkState: WorkInfo.State?,
    syncProgressText: String?,
    lastSyncSummary: LastSyncSummary?,
    remoteSyncJobs: List<SyncJobDto>,
    syncJobsLoading: Boolean,
    onPickFolder: () -> Unit,
    onTogglePeriodic: (Boolean) -> Unit,
    onToggleWifiOnly: (Boolean) -> Unit,
    onTriggerSyncNow: () -> Unit,
    onClearLedger: () -> Unit,
    onRefreshRemoteJobs: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val isRunning = manualWorkState == WorkInfo.State.RUNNING || periodicWorkState == WorkInfo.State.RUNNING

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Folder selection card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("Folder źródłowy (SAF)", style = MaterialTheme.typography.titleMedium)
                Text(
                    text = folderLabel ?: "Nie wybrano folderu lokalnego",
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (folderLabel != null) {
                        MaterialTheme.colorScheme.primary
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = onPickFolder) {
                        Icon(Icons.Rounded.Folder, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(if (folderLabel == null) "Wybierz folder" else "Zmień folder")
                    }
                    Button(
                        onClick = onTriggerSyncNow,
                        enabled = folderLabel != null && !isRunning,
                    ) {
                        Icon(Icons.Rounded.Sync, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Synchronizuj teraz")
                    }
                }
                if (isRunning) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                    Text(
                        text = syncProgressText ?: "Synchronizacja w toku...",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
            }
        }

        // WorkManager settings card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Harmonogram WorkManager", style = MaterialTheme.typography.titleMedium)

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Synchronizacja cykliczna", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            text = "Co $intervalMinutes min w tle (tylko nowe i zmienione pliki)",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = periodicEnabled,
                        onCheckedChange = onTogglePeriodic,
                    )
                }

                HorizontalDivider()

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Tylko przez Wi-Fi", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            text = "Wymagaj sieci nielimitowanej (UNMETERED) dla zadań cyklicznych",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = wifiOnly,
                        onCheckedChange = onToggleWifiOnly,
                    )
                }

                HorizontalDivider()

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Lokalny rejestr deduplikacji", style = MaterialTheme.typography.bodyLarge)
                        Text(
                            text = "Zapamiętane pliki: $trackedFilesCount",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    OutlinedButton(
                        onClick = onClearLedger,
                        enabled = trackedFilesCount > 0 && !isRunning,
                    ) {
                        Icon(Icons.Rounded.DeleteSweep, contentDescription = null)
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Wyczyść")
                    }
                }
            }
        }

        // Last local sync summary
        if (lastSyncSummary != null) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text("Ostatnia synchronizacja na urządzeniu", style = MaterialTheme.typography.titleMedium)
                    Text(
                        text = lastSyncSummary.message,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Text(
                        text = "Wysłano: ${lastSyncSummary.uploadedCount} • Pominięto: ${lastSyncSummary.skippedCount} • Błędy: ${lastSyncSummary.failedCount}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = "Czas: ${formatEpoch(lastSyncSummary.timestampEpochMs)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        // Remote backend sync jobs (GET /api/sync/jobs)
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("Zadania na serwerze (/api/sync/jobs)", style = MaterialTheme.typography.titleMedium)
                    IconButton(onClick = onRefreshRemoteJobs) {
                        Icon(Icons.Rounded.Refresh, contentDescription = "Odśwież zadania")
                    }
                }

                if (syncJobsLoading) {
                    LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                }

                if (remoteSyncJobs.isEmpty()) {
                    Text(
                        text = "Brak zarejestrowanych zadań synchronizacji na serwerze.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    remoteSyncJobs.take(6).forEach { job ->
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text(
                                text = "${job.device} — ${job.status} (${job.progress}%)",
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            Text(
                                text = "W kolejce: ${job.filesQueued} • Ostatnio: ${job.lastSync}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            Spacer(modifier = Modifier.height(6.dp))
                        }
                    }
                }
            }
        }
    }
}

private fun formatEpoch(epochMs: Long): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.getDefault())
    return fmt.format(Date(epochMs))
}

// Enhanced GPS with high-precision calibration
let parkingData = JSON.parse(localStorage.getItem('parkingData')) || [];
let currentLocation = null; // Stores the best recorded location { lat, lng, accuracy }
let currentParking = null; // Stores the currently viewed parking spot
let cameraStream = null;
let currentPhoto = null;
let accuracyMode = 'high';
let calibrationTimeout; // Replaced interval with timeout for overall max time
let watchId = null; // For navigator.geolocation.watchPosition
let bestAccuracy = 10000;
let bestPosition = null;
let mapInstance = null; // For leaflet map object
let currentMarker = null;
let currentCircle = null;

// DOM Elements
const homeScreen = document.getElementById('home-screen');
const parkScreen = document.getElementById('park-screen');
const findScreen = document.getElementById('find-screen');
const navigationScreen = document.getElementById('navigation-screen');
const photoScreen = document.getElementById('photo-screen');
const findVehicleBtn = document.getElementById('find-vehicle-btn');
const saveParkingBtn = document.getElementById('save-parking-btn');
const parkMapElement = document.getElementById('park-map');
const findMapElement = document.getElementById('find-map');
const navMapElement = document.getElementById('nav-map');

// Constants
const MAX_HIGH_ACCURACY_TIME_MS = 30000; // 30 seconds
const MAX_MEDIUM_ACCURACY_TIME_MS = 15000; // 15 seconds
const MAX_LOW_ACCURACY_TIME_MS = 5000; // 5 seconds

const ACCURACY_TARGETS = {
    'high': 20, // meters
    'medium': 50, // meters
    'low': 100 // meters
};

// Initialize the app
function initApp() {
    updateParkingHistory();
    updateFindButton();
    setupEventListeners();
    setupCamera();
    setupPWA();
    initHomeMap();
}

function initHomeMap() {
    // Basic map initialization for home screen (optional, can stay a placeholder for offline)
    // For a truly offline experience, you would need pre-cached map tiles.
    // For this PWA structure, we keep it as a placeholder to ensure offline functionality.
}

// Setup event listeners
function setupEventListeners() {
    document.getElementById('park-here-btn').addEventListener('click', () => {
        switchScreen(parkScreen);
        initParkMap();
        startHighAccuracyCalibration();
    });
    
    document.getElementById('find-vehicle-btn').addEventListener('click', () => {
        if (parkingData.length === 0) return alert('No parking spot saved yet.');
        currentParking = parkingData[0]; // Always default to the most recent spot
        switchScreen(findScreen);
        displayParkingInfo(currentParking);
        initFindMap();
    });
    
    document.getElementById('start-navigation-btn').addEventListener('click', () => {
        if (!currentParking) return;
        switchScreen(navigationScreen);
        initNavMap(currentParking);
        startNavigation(currentParking);
    });
    
    document.getElementById('back-from-park').addEventListener('click', () => {
        stopCalibration();
        switchScreen(homeScreen);
    });
    
    document.getElementById('back-from-find').addEventListener('click', () => {
        switchScreen(homeScreen);
    });
    
    document.getElementById('back-from-nav').addEventListener('click', () => {
        stopNavigation();
        switchScreen(findScreen);
        displayParkingInfo(currentParking); // Re-render find screen info
    });
    
    document.getElementById('back-from-photo').addEventListener('click', () => {
        switchScreen(findScreen);
    });

    saveParkingBtn.addEventListener('click', saveParkingLocation);
}

function switchScreen(newScreen) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    newScreen.classList.add('active');
}

// --- GPS ACCURACY AND CALIBRATION FUNCTIONS ---

function getTargetAccuracy() {
    return ACCURACY_TARGETS[accuracyMode] || 50;
}

function getMaxTime() {
    switch(accuracyMode) {
        case 'high': return MAX_HIGH_ACCURACY_TIME_MS;
        case 'medium': return MAX_MEDIUM_ACCURACY_TIME_MS;
        case 'low': return MAX_LOW_ACCURACY_TIME_MS;
        default: return MAX_MEDIUM_ACCURACY_TIME_MS;
    }
}

function selectAccuracyMode(mode) {
    accuracyMode = mode;
    
    // Update UI
    document.querySelectorAll('.accuracy-option').forEach(opt => opt.classList.remove('active'));
    document.getElementById(mode + '-accuracy').classList.add('active');
    
    // Restart calibration with new mode
    stopCalibration();
    startHighAccuracyCalibration();
}

function startHighAccuracyCalibration() {
    parkMapElement.innerHTML = `<i class="fas fa-satellite" style="font-size: 40px; margin-bottom: 10px; color: #3498db;"></i><span>Averaging positions...</span>`;
    document.getElementById('coordinates-display').style.display = 'none';
    bestAccuracy = 10000;
    bestPosition = null;
    saveParkingBtn.disabled = true;

    if (!navigator.geolocation) {
        showGPSError('Geolocation not supported.');
        return;
    }

    const options = {
        enableHighAccuracy: true,
        timeout: 30000,
        maximumAge: 0
    };

    // Use watchPosition for continuous, refining updates
    watchId = navigator.geolocation.watchPosition(
        (position) => {
            const accuracy = position.coords.accuracy;
            
            // Only update best position if the accuracy is better
            if (accuracy < bestAccuracy) {
                bestAccuracy = accuracy;
                bestPosition = position;
                currentLocation = {
                    lat: position.coords.latitude,
                    lng: position.coords.longitude,
                    accuracy: accuracy
                };
                updateCalibrationDisplay(accuracy);
                initMap(parkMapElement.id, currentLocation, currentMarker, currentCircle);

                if (accuracy <= getTargetAccuracy()) {
                    showAccuracyAchieved(accuracy);
                    stopCalibration(); // Stop watching once target is met
                }
            }
        },
        (error) => {
            handleGPSError(error);
        },
        options
    );

    // Set a maximum time limit for calibration
    calibrationTimeout = setTimeout(() => {
        stopCalibration();
        if (bestPosition) {
            showFinalAccuracy(bestAccuracy);
        } else {
            showGPSError('GPS timed out. Using last known location (if any).');
        }
    }, getMaxTime());
}

function updateCalibrationDisplay(accuracy) {
    const accuracyValue = document.getElementById('accuracy-value');
    const accuracyBar = document.getElementById('accuracy-bar');
    const calibrationTip = document.getElementById('calibration-tip');
    const gpsStatus = document.getElementById('gps-status');
    const targetAccuracy = getTargetAccuracy();
    
    // Update status bar
    gpsStatus.innerHTML = `<i class="fas fa-satellite-dish gps-loading"></i> <span id="gps-status-text">Calibrating... (${Math.round((getMaxTime() - (Date.now() - startTime))/1000)}s left)</span>`;
    
    // Update accuracy value
    accuracyValue.textContent = `${Math.round(accuracy)} meters`;
    
    // Update progress bar (inverse - lower accuracy number is better)
    let progress = Math.max(0, 100 - (accuracy / 100) * 100); // Scale 0-100m to 100-0%
    if (accuracy < 100) {
        progress = 100 + Math.max(0, 100 - (accuracy / targetAccuracy) * 100); // Visual boost for hitting the target
    }
    accuracyBar.style.width = Math.min(progress, 100) + '%';
    
    // Update tips based on accuracy
    if (accuracy > 100) {
        calibrationTip.textContent = '🔍 Move to open area for better GPS signal';
        accuracyBar.style.backgroundColor = '#e74c3c';
    } else if (accuracy > targetAccuracy) {
        calibrationTip.textContent = '📡 Fine-tuning position, please hold steady...';
        accuracyBar.style.backgroundColor = '#f39c12';
    } else {
        calibrationTip.textContent = `✅ Target precision (${targetAccuracy}m) achieved! Ready.`;
        accuracyBar.style.backgroundColor = '#27ae60';
    }
}

function showAccuracyAchieved(accuracy) {
    const gpsStatus = document.getElementById('gps-status');
    const accuracyText = accuracy <= 20 ? 'High' : accuracy <= 50 ? 'Medium' : 'Approximate';
    
    gpsStatus.innerHTML = `<i class="fas fa-check-circle gps-success"></i> **${accuracyText} precision achieved!** (${Math.round(accuracy)}m)`;
    
    document.getElementById('coordinates-display').style.display = 'block';
    document.getElementById('coordinates-text').textContent = `Lat: ${currentLocation.lat.toFixed(6)}, Lng: ${currentLocation.lng.toFixed(6)}`;
    
    saveParkingBtn.disabled = false;
    parkMapElement.querySelector('span').textContent = `Precision: ${Math.round(accuracy)} meters`;
    clearTimeout(calibrationTimeout);
}

function showFinalAccuracy(accuracy) {
    const gpsStatus = document.getElementById('gps-status');
    const accuracyLevel = accuracy <= 20 ? 'High' : accuracy <= 50 ? 'Medium' : 'Approximate';
    const icon = accuracy <= 20 ? 'fa-bullseye' : accuracy <= 50 ? 'fa-map-marker-alt' : 'fa-location-arrow';
    const color = accuracy <= 20 ? '#27ae60' : accuracy <= 50 ? '#f39c12' : '#e74c3c';
    
    gpsStatus.innerHTML = `<i class="fas ${icon}" style="color: ${color};"></i> **Calibration Complete.** ${accuracyLevel} accuracy (${Math.round(accuracy)}m)`;
    
    document.getElementById('coordinates-display').style.display = 'block';
    document.getElementById('coordinates-text').textContent = `Lat: ${currentLocation.lat.toFixed(6)}, Lng: ${currentLocation.lng.toFixed(6)}`;
    
    saveParkingBtn.disabled = false;
    parkMapElement.querySelector('span').textContent = `Final Precision: ${Math.round(accuracy)} meters`;
}

function stopCalibration() {
    clearTimeout(calibrationTimeout);
    if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
    }
}

function handleGPSError(error) {
    let errorMessage = "GPS signal lost or unavailable.";
    
    switch(error.code) {
        case error.PERMISSION_DENIED:
            errorMessage = "Location access denied. Please enable permissions.";
            break;
        case error.POSITION_UNAVAILABLE:
            errorMessage = "GPS unavailable. Try an outdoor area with a clear sky view.";
            break;
        case error.TIMEOUT:
            errorMessage = "GPS timeout. Calibration attempt failed.";
            break;
    }
    
    showGPSError(errorMessage);
    stopCalibration();
}

function showGPSError(message) {
    const gpsStatus = document.getElementById('gps-status');
    gpsStatus.innerHTML = `<i class="fas fa-exclamation-triangle gps-error"></i> ${message}`;
    
    parkMapElement.innerHTML = `
        <i class="fas fa-exclamation-triangle" style="font-size: 40px; margin-bottom: 10px; color: #e74c3c;"></i>
        <span>${message}</span>
    `;
    saveParkingBtn.disabled = true;
    document.getElementById('calibration-tip').textContent = 'Cannot get location. Check device settings.';
}

function manualLocationAdjustment() {
    if (!bestPosition) {
        alert('Please wait for initial GPS data first.');
        return;
    }
    
    const confirmation = confirm('Force Save? This will use the current best recorded location, regardless of accuracy.');
    if (confirmation) {
        stopCalibration();
        showFinalAccuracy(bestAccuracy); // Show the best we got
    }
}


// --- MAP INITIALIZATION ---
function initMap(mapId, location, marker, circle) {
    const isPlaceholder = document.getElementById(mapId).classList.contains('map-placeholder');
    if (isPlaceholder) {
        document.getElementById(mapId).innerHTML = ''; // Remove placeholder content
        document.getElementById(mapId).classList.remove('map-placeholder');
    }

    if (!maps[mapId]) {
        maps[mapId] = L.map(mapId).setView([location.lat, location.lng], 18);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
            maxZoom: 20
        }).addTo(maps[mapId]);
    } else {
        maps[mapId].setView([location.lat, location.lng], 18);
    }

    if (marker) {
        maps[mapId].removeLayer(marker);
    }
    if (circle) {
        maps[mapId].removeLayer(circle);
    }

    // Add marker and accuracy circle
    marker = L.marker([location.lat, location.lng]).addTo(maps[mapId])
        .bindPopup(`**Accuracy:** ${Math.round(location.accuracy)}m`)
        .openPopup();
    
    circle = L.circle([location.lat, location.lng], {
        color: '#3498db',
        fillColor: '#3498db',
        fillOpacity: 0.2,
        radius: location.accuracy // Radius in meters
    }).addTo(maps[mapId]);

    // Store references for cleanup/update
    if (mapId === parkMapElement.id) {
        currentMarker = marker;
        currentCircle = circle;
    }
    // Note: To avoid complexity, we only fully manage map instances in the park screen.
    // The find/nav maps use static markers for simplicity in this combined file.
}

function initParkMap() {
    // Only set the initial placeholder state, the actual map initialization 
    // happens inside handleAccuratePosition to ensure we have valid coordinates.
    // This function ensures the map is ready for the GPS updates.
    if (maps[parkMapElement.id]) {
        maps[parkMapElement.id].remove();
        delete maps[parkMapElement.id];
    }
    parkMapElement.classList.add('map-placeholder');
    parkMapElement.innerHTML = `<i class="fas fa-satellite" style="font-size: 40px; margin-bottom: 10px; color: #3498db;"></i><span>Averaging positions...</span>`;
}

function initFindMap() {
    if (!currentParking) return;

    // Remove old map instance if it exists
    if (maps[findMapElement.id]) {
        maps[findMapElement.id].remove();
        delete maps[findMapElement.id];
    }
    
    // Create new map instance
    findMapElement.classList.remove('map-placeholder');
    findMapElement.innerHTML = '';
    maps[findMapElement.id] = L.map(findMapElement.id).setView([currentParking.lat, currentParking.lng], 18);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 20
    }).addTo(maps[findMapElement.id]);

    // Add parking marker
    L.marker([currentParking.lat, currentParking.lng]).addTo(maps[findMapElement.id])
        .bindPopup(`**Parked Here:** ${currentParking.note}<br>Accuracy: ${Math.round(currentParking.accuracy)}m`)
        .openPopup();

    // Add accuracy circle
    L.circle([currentParking.lat, currentParking.lng], {
        color: '#e74c3c',
        fillColor: '#e74c3c',
        fillOpacity: 0.2,
        radius: currentParking.accuracy
    }).addTo(maps[findMapElement.id]);

    // Optional: Get current location to show distance/user position
    navigator.geolocation.getCurrentPosition(function(position) {
        L.marker([position.coords.latitude, position.coords.longitude], {
            icon: L.divIcon({className: 'user-marker', html: '<i class="fas fa-person-walking" style="font-size: 24px; color: #3498db;"></i>'})
        }).addTo(maps[findMapElement.id])
          .bindPopup('Your Current Location');

        const bounds = L.latLngBounds([
            [currentParking.lat, currentParking.lng],
            [position.coords.latitude, position.coords.longitude]
        ]);
        maps[findMapElement.id].fitBounds(bounds.pad(0.5)); // Zoom out to fit both markers
    });
}

// --- NAVIGATION ---
let navWatchId = null;

function initNavMap(parking) {
    if (maps[navMapElement.id]) {
        maps[navMapElement.id].remove();
        delete maps[navMapElement.id];
    }
    
    navMapElement.classList.remove('map-placeholder');
    navMapElement.innerHTML = '';
    maps[navMapElement.id] = L.map(navMapElement.id).setView([parking.lat, parking.lng], 18);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        maxZoom: 20
    }).addTo(maps[navMapElement.id]);
    
    // Add parking marker
    L.marker([parking.lat, parking.lng], {
        icon: L.divIcon({className: 'parking-target-marker', html: '<i class="fas fa-car-side" style="font-size: 24px; color: #27ae60;"></i>'})
    }).addTo(maps[navMapElement.id])
      .bindPopup(`**Your Vehicle:** ${parking.note}`);
}

function startNavigation(parking) {
    const navDistance = document.getElementById('nav-distance');
    const navTime = document.getElementById('nav-time');
    const navInstruction = document.getElementById('nav-instruction');
    const parkingLat = parking.lat;
    const parkingLng = parking.lng;
    
    const navOptions = {
        enableHighAccuracy: true,
        maximumAge: 5000 // use a fresh position
    };

    navWatchId = navigator.geolocation.watchPosition(
        (position) => {
            const currentLat = position.coords.latitude;
            const currentLng = position.coords.longitude;
            const distance = calculateDistance(currentLat, currentLng, parkingLat, parkingLng);
            const walkingTime = calculateWalkingTime(distance);
            const direction = getDirection(currentLat, currentLng, parkingLat, parkingLng);

            // Update UI
            navDistance.textContent = `${distance.toFixed(0)} meters`;
            navTime.textContent = `~${walkingTime} minutes`;
            navInstruction.innerHTML = `<i class="fas fa-walking"></i> Walk **${direction}** toward your vehicle.`;
            
            // Map updates (simple point-to-point for PWA simplicity)
            const map = maps[navMapElement.id];
            
            // Remove old user marker/polyline
            if (map.userMarker) map.removeLayer(map.userMarker);
            if (map.routeLine) map.removeLayer(map.routeLine);

            // Add new user marker
            map.userMarker = L.marker([currentLat, currentLng], {
                icon: L.divIcon({className: 'user-marker', html: '<i class="fas fa-person-walking" style="font-size: 24px; color: #3498db;"></i>'})
            }).addTo(map)
              .bindPopup('Your Current Location').openPopup();

            // Draw simple route line
            const latlngs = [
                [currentLat, currentLng],
                [parkingLat, parkingLng]
            ];
            map.routeLine = L.polyline(latlngs, {color: '#e74c3c', dashArray: '5, 10'}).addTo(map);

            // Keep map centered between car and user
            const bounds = L.latLngBounds(latlngs);
            map.fitBounds(bounds.pad(0.5));

            // Check if arrived
            if (distance < (parking.accuracy + position.coords.accuracy)) {
                navInstruction.innerHTML = `<i class="fas fa-check-circle gps-success"></i> **You have arrived!**`;
                stopNavigation();
            }
        },
        (error) => {
            navInstruction.innerHTML = `<i class="fas fa-exclamation-triangle gps-error"></i> Navigation Error: ${error.message}.`;
        },
        navOptions
    );
}

function stopNavigation() {
    if (navWatchId !== null) {
        navigator.geolocation.clearWatch(navWatchId);
        navWatchId = null;
    }
    // Clean up map layers (optional for simplicity, but good practice)
    const map = maps[navMapElement.id];
    if (map) {
        if (map.userMarker) map.removeLayer(map.userMarker);
        if (map.routeLine) map.removeLayer(map.routeLine);
    }
}

// --- CORE APP LOGIC ---

function saveParkingLocation() {
    if (!currentLocation) {
        alert('Please wait for location detection or enable GPS permissions.');
        return;
    }
    
    const note = document.getElementById('parking-note').value.trim();
    const now = new Date();
    
    const parkingRecord = {
        id: Date.now(),
        lat: currentLocation.lat,
        lng: currentLocation.lng,
        accuracy: currentLocation.accuracy,
        accuracyLevel: currentLocation.accuracy <= 20 ? 'high' : 
                       currentLocation.accuracy <= 50 ? 'medium' : 'low',
        note: note || `Parked (${Math.round(currentLocation.accuracy)}m accuracy)`,
        timestamp: now.toISOString(),
        displayTime: now.toLocaleString(),
        photo: currentPhoto // Base64 image data
    };
    
    parkingData.unshift(parkingRecord);
    localStorage.setItem('parkingData', JSON.stringify(parkingData));
    
    // Show success message and clean up
    document.getElementById('gps-status').innerHTML = `<i class="fas fa-check-circle gps-success"></i> Location saved successfully!`;
    parkMapElement.innerHTML = `
        <i class="fas fa-check-circle" style="font-size: 40px; margin-bottom: 10px; color: #27ae60;"></i>
        <span>Location saved with ${Math.round(currentLocation.accuracy)}m precision!</span>
        ${currentPhoto ? '<br><small>Photo saved</small>' : ''}
    `;
    
    // Reset state
    document.getElementById('parking-note').value = '';
    currentPhoto = null;
    stopCalibration();
    stopCamera();

    // Return to home screen
    setTimeout(() => {
        switchScreen(homeScreen);
        updateParkingHistory();
        updateFindButton();
    }, 1500);
}

function updateParkingHistory() {
    const parkingHistory = document.getElementById('parking-history');
    
    if (parkingData.length === 0) {
        parkingHistory.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-history"></i>
                <div>No parking history yet</div>
            </div>
        `;
        return;
    }
    
    let historyHTML = '';
    parkingData.forEach((parking, index) => {
        const isCurrent = index === 0;
        const accuracyBadge = parking.accuracy <= 20 ? 'accuracy-high' : 
                              parking.accuracy <= 50 ? 'accuracy-medium' : 'accuracy-low';
        const accuracyText = parking.accuracy <= 20 ? 'High' : 
                             parking.accuracy <= 50 ? 'Medium' : 'Low';
        
        historyHTML += `
            <div class="history-item" data-id="${parking.id}">
                ${parking.photo ? `<img src="${parking.photo}" class="photo-thumbnail" alt="Parking spot">` : '<div style="width: 50px;"><i class="fas fa-car" style="color:#7f8c8d;font-size: 24px;"></i></div>'}
                <div class="location-info">
                    <div class="location-name">${parking.note}</div>
                    <div class="location-time">${parking.displayTime}</div>
                    <div style="font-size: 11px; color: #7f8c8d;">
                        <span class="accuracy-badge ${accuracyBadge}" style="font-size: 10px; padding: 2px 6px;">${accuracyText} Precision</span>
                    </div>
                </div>
                ${isCurrent ? '<i class="fas fa-circle" style="color: #27ae60; font-size: 10px;" title="Current Spot"></i>' : ''}
            </div>
        `;
    });
    
    parkingHistory.innerHTML = historyHTML;
    
    // Add click event to history items
    document.querySelectorAll('.history-item').forEach(item => {
        item.addEventListener('click', function() {
            const id = parseInt(this.getAttribute('data-id'));
            const parking = parkingData.find(p => p.id === id);
            if (parking) {
                currentParking = parking;
                switchScreen(findScreen);
                displayParkingInfo(parking);
                initFindMap();
            }
        });
    });
}

function updateFindButton() {
    findVehicleBtn.disabled = parkingData.length === 0;
    document.getElementById('start-navigation-btn').disabled = parkingData.length === 0;
}

function displayParkingInfo(parking) {
    const now = new Date();
    const parkTime = new Date(parking.timestamp);
    const timeDiffMinutes = Math.round((now - parkTime) / (1000 * 60));
    const timeDisplay = timeDiffMinutes < 60 ? `${timeDiffMinutes} minutes ago` : 
                        timeDiffMinutes < (24 * 60) ? `${Math.round(timeDiffMinutes/60)} hours ago` :
                        parking.displayTime;
    
    const currentParkingInfo = document.getElementById('current-parking-info');
    const viewPhotoBtn = document.getElementById('view-photo-btn');
    
    // Show/hide photo button
    if (parking.photo) {
        viewPhotoBtn.style.display = 'block';
        viewPhotoBtn.onclick = function() {
            document.getElementById('full-size-photo').src = parking.photo;
            document.getElementById('photo-info').innerHTML = `
                <div style="background: #f8f9fa; padding: 15px; border-radius: 10px;">
                    <div>**Note:** ${parking.note}</div>
                    <div>**Time:** ${parking.displayTime}</div>
                    <div>**Accuracy:** ${Math.round(parking.accuracy)} meters</div>
                </div>
            `;
            switchScreen(photoScreen);
        };
    } else {
        viewPhotoBtn.style.display = 'none';
    }
    
    // Calculate distance if we have current location
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(function(position) {
            const currentLat = position.coords.latitude;
            const currentLng = position.coords.longitude;
            const distance = calculateDistance(currentLat, currentLng, parking.lat, parking.lng);
            const walkingTime = calculateWalkingTime(distance);
            
            currentParkingInfo.innerHTML = `
                <div style="background: #e8f4fd; padding: 15px; border-radius: 10px; margin-bottom: 20px;">
                    <div style="margin-bottom: 10px;">
                        **Note:** ${parking.note}
                    </div>
                    <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                        <span>Parked:</span>
                        <span style="font-weight: 600;">${timeDisplay}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                        <span>**Distance to Car:**</span>
                        <span style="font-weight: 600; color: #e74c3c;">${distance < 5 ? 'You are here!' : distance.toFixed(0) + ' meters'}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between;">
                        <span>Walking time:</span>
                        <span style="font-weight: 600;">~${walkingTime} minutes</span>
                    </div>
                    <div style="margin-top: 10px; font-size: 12px; color: #7f8c8d;">
                        Location accuracy: ${Math.round(parking.accuracy)} meters
                    </div>
                </div>
            `;
            document.getElementById('start-navigation-btn').disabled = distance < 5; // Disable if already at the car
        }, function() {
             // Geolocation error fallback
             renderBasicParkingInfo(parking, timeDisplay);
        });
    } else {
        // Browser doesn't support geolocation fallback
        renderBasicParkingInfo(parking, timeDisplay);
    }
}

function renderBasicParkingInfo(parking, timeDisplay) {
     document.getElementById('current-parking-info').innerHTML = `
        <div style="background: #fdf3e8; padding: 15px; border-radius: 10px; margin-bottom: 20px;">
            <div style="margin-bottom: 10px;">
                **Note:** ${parking.note}
            </div>
            <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                <span>Parked:</span>
                <span style="font-weight: 600;">${timeDisplay}</span>
            </div>
            <div style="font-size: 12px; color: #e74c3c; margin-top: 10px;">
                <i class="fas fa-exclamation-triangle"></i> Cannot calculate distance: Current GPS is unavailable.
            </div>
        </div>
    `;
    document.getElementById('start-navigation-btn').disabled = true;
}


// --- UTILITY FUNCTIONS ---
function calculateDistance(lat1, lon1, lat2, lon2) {
    const R = 6371e3; // metres
    const φ1 = lat1 * Math.PI/180;
    const φ2 = lat2 * Math.PI/180;
    const Δφ = (lat2-lat1) * Math.PI/180;
    const Δλ = (lon2-lon1) * Math.PI/180;

    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

    return R * c; // distance in meters
}

function calculateWalkingTime(distance) {
    const walkingSpeedMetersPerSecond = 1.4; // 1.4 m/s is ~5km/h
    const timeInSeconds = distance / walkingSpeedMetersPerSecond;
    return Math.ceil(timeInSeconds / 60); // time in minutes
}

function getDirection(lat1, lon1, lat2, lon2) {
    const dLon = (lon2 - lon1) * Math.PI/180;
    const y = Math.sin(dLon) * Math.cos(lat2 * Math.PI/180);
    const x = Math.cos(lat1 * Math.PI/180) * Math.sin(lat2 * Math.PI/180) - 
              Math.sin(lat1 * Math.PI/180) * Math.cos(lat2 * Math.PI/180) * Math.cos(dLon);
    let brng = Math.atan2(y, x);
    brng = brng * 180 / Math.PI; // Convert to degrees
    brng = (brng + 360) % 360; // Normalize to 0-360

    if (brng >= 337.5 || brng < 22.5) return 'North';
    if (brng >= 22.5 && brng < 67.5) return 'North-East';
    if (brng >= 67.5 && brng < 112.5) return 'East';
    if (brng >= 112.5 && brng < 157.5) return 'South-East';
    if (brng >= 157.5 && brng < 202.5) return 'South';
    if (brng >= 202.5 && brng < 247.5) return 'South-West';
    if (brng >= 247.5 && brng < 292.5) return 'West';
    if (brng >= 292.5 && brng < 337.5) return 'North-West';
    return 'Direction Unknown';
}

// --- CAMERA FUNCTIONS ---
async function startCamera() {
    const cameraPreview = document.getElementById('camera-preview');
    try {
        cameraStream = await navigator.mediaDevices.getUserMedia({ 
            video: { facingMode: 'environment' } 
        });
        cameraPreview.srcObject = cameraStream;
        cameraPreview.style.display = 'block';
        document.getElementById('start-camera-btn').style.display = 'none';
        document.getElementById('capture-btn').style.display = 'block';
    } catch (error) {
        alert('Camera access denied. You can still save location without a photo.');
    }
}

function capturePhoto() {
    const cameraPreview = document.getElementById('camera-preview');
    const photoCanvas = document.getElementById('photo-canvas');
    const photoPreview = document.getElementById('photo-preview');
    
    const context = photoCanvas.getContext('2d');
    photoCanvas.width = cameraPreview.videoWidth;
    photoCanvas.height = cameraPreview.videoHeight;
    context.drawImage(cameraPreview, 0, 0, photoCanvas.width, photoCanvas.height);
    
    currentPhoto = photoCanvas.toDataURL('image/jpeg', 0.8); // 0.8 compression for smaller file size
    photoPreview.src = currentPhoto;
    photoPreview.style.display = 'block';
    cameraPreview.style.display = 'none';
    document.getElementById('capture-btn').style.display = 'none';
    document.getElementById('retake-btn').style.display = 'block';
    
    stopCameraStream();
}

function retakePhoto() {
    currentPhoto = null;
    document.getElementById('photo-preview').style.display = 'none';
    document.getElementById('retake-btn').style.display = 'none';
    document.getElementById('start-camera-btn').style.display = 'block';
    startCamera();
}

function stopCameraStream() {
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
    }
    document.getElementById('camera-preview').style.display = 'none';
}

function setupCamera() {
    document.getElementById('start-camera-btn').addEventListener('click', startCamera);
    document.getElementById('capture-btn').addEventListener('click', capturePhoto);
    document.getElementById('retake-btn').addEventListener('click', retakePhoto);
}


// --- PWA INSTALLATION ---
function setupPWA() {
    let deferredPrompt;
    const installPrompt = document.getElementById('install-prompt');
    const installBtn = document.getElementById('install-btn');
    const dismissBtn = document.getElementById('dismiss-install');

    window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPrompt = e;
        installPrompt.style.display = 'flex';
    });

    installBtn.addEventListener('click', async () => {
        if (deferredPrompt) {
            deferredPrompt.prompt();
            const { outcome } = await deferredPrompt.userChoice;
            if (outcome === 'accepted') {
                installPrompt.style.display = 'none';
            }
            deferredPrompt = null;
        }
    });

    dismissBtn.addEventListener('click', () => {
        installPrompt.style.display = 'none';
    });
}

// Initialize the app when loaded
window.addEventListener('DOMContentLoaded', initApp);
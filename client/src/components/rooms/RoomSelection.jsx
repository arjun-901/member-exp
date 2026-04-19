import { useEffect, useState } from 'react'
import { Button, Container, Grid, TextField, Typography, Card, CardContent, CardActions, Stack, Alert } from '@mui/material'
import { Link as RouterLink, useNavigate } from 'react-router-dom'
import { getUserGroupsService, joinGroupService } from '../../services/groupServices'
import Loading from '../loading'
import configData from '../../config.json'

export default function RoomSelection() {
  const [loading, setLoading] = useState(true)
  const [groups, setGroups] = useState([])
  const [roomCode, setRoomCode] = useState('')
  const [alertMessage, setAlertMessage] = useState('')
  const [showAlert, setShowAlert] = useState(false)
  const profile = JSON.parse(localStorage.getItem('profile'))
  const emailId = profile?.emailId
  const navigate = useNavigate()

  useEffect(() => {
    const fetchGroups = async () => {
      setLoading(true)
      const response = await getUserGroupsService(profile)
      if (response && response.data && response.data.groups) {
        setGroups(response.data.groups)
      }
      setLoading(false)
    }
    fetchGroups()
  }, [])

  const handleJoin = async () => {
    setShowAlert(false)
    if (!roomCode.trim()) {
      setAlertMessage('Please enter a room code')
      setShowAlert(true)
      return
    }
    const response = await joinGroupService({ groupCode: roomCode.trim().toUpperCase() }, setShowAlert, setAlertMessage)
    if (response && response.data && response.data.Id) {
      navigate(configData.VIEW_GROUP_URL + response.data.Id)
    }
  }

  const checkActive = (split) => {
    if (!split) return false
    for (const key in split) {
      if (Object.prototype.hasOwnProperty.call(split, key)) {
        if (Math.round(split[key]) !== 0) return true
      }
    }
    return false
  }

  return (
    <Container maxWidth="xl">
      {loading ? <Loading /> :
        <Grid container spacing={4}>
          <Grid item xs={12} md={6}>
            <Card>
              <CardContent>
                <Typography variant="h4" gutterBottom>
                  Welcome to your Home
                </Typography>
                <Typography variant="body1" sx={{ mb: 2 }}>
                  Create a new room or enter an existing room code to join a group.
                </Typography>
                <Stack spacing={2}>
                  <TextField
                    label="Enter room code"
                    fullWidth
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value)}
                    inputProps={{ style: { textTransform: 'uppercase' } }}
                  />
                  <Button size="large" variant="contained" onClick={handleJoin}>
                    Join Room
                  </Button>
                  <Button
                    size="large"
                    variant="outlined"
                    component={RouterLink}
                    to={configData.CREATE_GROUP_URL}
                  >
                    Create New Room
                  </Button>
                  {showAlert && <Alert severity="error">{alertMessage}</Alert>}
                </Stack>
              </CardContent>
            </Card>
          </Grid>

          <Grid item xs={12} md={6}>
            <Card>
              <CardContent>
                <Typography variant="h5" gutterBottom>
                  Your Rooms
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Access your existing rooms from here.
                </Typography>
                {groups.length === 0 ? (
                  <Typography>No rooms found yet. Create one to get started.</Typography>
                ) : (
                  <Grid container spacing={2}>
                    {groups.map((group) => (
                      <Grid item xs={12} key={group._id}>
                        <Card variant="outlined">
                          <CardContent>
                            <Typography variant="h6">{group.groupName}</Typography>
                            <Typography variant="body2" color="text.secondary">
                              {group.groupDescription || 'No description'}
                            </Typography>
                            <Typography variant="body2" sx={{ mt: 1 }}>
                              Room Code: {group.groupCode}
                            </Typography>
                          </CardContent>
                          <CardActions>
                            <Button
                              size="small"
                              component={RouterLink}
                              to={configData.VIEW_GROUP_URL + group._id}
                            >
                              Open Room
                            </Button>
                          </CardActions>
                        </Card>
                      </Grid>
                    ))}
                  </Grid>
                )}
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      }
    </Container>
  )
}
